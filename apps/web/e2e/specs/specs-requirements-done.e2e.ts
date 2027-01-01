/**
 * GRN-8: **Are the requirements done?** (`builtin/requirements-done`), a chip on requirements and feature documents,
 * on the skill's own fixture project (`specs-projects/greenfield-research`, built as the nightly suite builds it) with a
 * spec added for its requirements and design.
 *
 * - The drawer's suggested skills on the Online booking feature document and on a spec's requirements are Are the
 *   requirements done?, Organise features, Quick requirements Q&A and Review requirements (the writing rules are no
 *   chip); a design suggests its own skills, Check design references first, and not this one. By keyboard the chip
 *   chooses the skill and, pressed again, removes it; nothing is sent. A Viewer has the chip too (asking is reading).
 *   With skills off for the organisation there is no chip; at 320 px nothing scrolls sideways; axe finds nothing serious.
 * - With runner containers: the Editor presses the chip and asks "Are the requirements done?"; the scripted model reads
 *   the two research notes as the person, then writes the summary and a comment on each of the two missing needs. They
 *   are the agent's threads on the whole document, the summary at the top of the Comments tab with its counts, each
 *   need with the research it cites.
 */
import type { Page } from '@playwright/test'
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { buildSkillProject } from './support/skill-projects.ts'
import { addProjectMember, clientOf, createSpec, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const QUESTION = 'Are the requirements done?'
const CHIPS = ['requirements-done', 'organise-features', 'quick-requirements-qa', 'review-requirements']

const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const box = (page: Page) => drawer(page).locator('[data-chat-question]')
const chip = (page: Page, name = 'requirements-done') => drawer(page).locator(`[data-chat-skill-suggestion="${name}"]`)
const chipNames = (page: Page) => drawer(page).locator('[data-chat-skill-suggestion]').evaluateAll((els) => els.map((e) => e.getAttribute('data-chat-skill-suggestion')))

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

/** Opens a document of the project, waits for its editor, and opens the agent drawer on it. */
async function openDrawerAt(page: Page, path: string): Promise<void> {
  await page.goto(path)
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await runDocumentAction(page, 'agent.chat')
  await expect(box(page)).toBeVisible({ timeout: 60_000 })
}

/** The agent is a tab of the panel beside the document, which has the button. */
const closeDrawer = (page: Page) => page.locator('[data-agent-drawer-close], [data-frame-close-panel]').filter({ visible: true }).first().click()

test('GRN-8: Are the requirements done? is a chip on requirements and feature documents, not on a design; by keyboard; a Viewer; skills off; 320 px', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(420_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  await shareConnection(team, model)
  const built = await buildSkillProject(team, 'greenfield-research', { editor: EDITOR, fakeGithub })
  await addProjectMember(team, built.projectId, VIEWER, 'viewer')
  expect(built.skills['requirements-done']?.source, 'a new project has its copy of the skill').toBe('builtin/requirements-done')
  await createSpec(team, built.projectId, { name: 'Booking changes', type: 'feature' })
  const at = (path: string) => `${specsPaths.project(team.orgSlug, built.key)}${path}`
  const feature = at('/features/online-booking')

  const editor = team.people[EDITOR]!.page
  let sends = 0
  editor.on('request', (r) => {
    if (r.method() === 'POST' && /\/agent-chats(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname)) sends++
  })

  // the feature document: the four requirements chips, this one first by title; the writing rules are no chip
  await openDrawerAt(editor, feature)
  await expect.poll(() => chipNames(editor), { timeout: 30_000 }).toEqual(CHIPS)
  await expect(chip(editor)).toHaveText('Are the requirements done?')
  await expect(chip(editor)).toHaveAttribute('aria-pressed', 'false')

  // by keyboard: Enter chooses it and leads into the box, where the question is still to be written; Enter on it again
  // removes it; nothing is sent
  await chip(editor).focus()
  await editor.keyboard.press('Enter')
  await expect(chip(editor)).toHaveAttribute('aria-pressed', 'true')
  await expect(drawer(editor).locator('[data-chat-skill="requirements-done"]')).toBeVisible()
  await expect(drawer(editor).locator('[data-chat-question]')).toBeFocused()
  await chip(editor).focus()
  await editor.keyboard.press('Enter')
  await expect(chip(editor)).toHaveAttribute('aria-pressed', 'false')
  await expect(drawer(editor).locator('[data-chat-skill]')).toHaveCount(0)
  // a double click: a chosen chip moves up, so the second click takes the choice back only when it is quicker than that. The chip that
  // stands at that place by then is never chosen instead
  await chip(editor).dblclick()
  await expect(drawer(editor).locator('[data-chat-skill-suggestion]:not([data-chat-skill-suggestion="requirements-done"])[aria-pressed="true"]')).toHaveCount(0)
  if ((await chip(editor).getAttribute('aria-pressed')) === 'false') await chip(editor).click()
  await expect(drawer(editor).locator('[data-chat-skill="requirements-done"]')).toBeVisible()
  await expectNoSeriousViolations(editor, { include: '[data-agent-drawer]' })
  await closeDrawer(editor)
  expect(sends, 'nothing was sent').toBe(0)

  // a spec's requirements: the same chips; its design: the design skills, not this one
  await openDrawerAt(editor, at('/s/booking-changes/requirements'))
  await expect.poll(() => chipNames(editor), { timeout: 30_000 }).toEqual(CHIPS)
  await closeDrawer(editor)
  await openDrawerAt(editor, at('/s/booking-changes/design'))
  await expect(chip(editor, 'check-design-references')).toBeVisible({ timeout: 30_000 })
  await expect(chip(editor)).toHaveCount(0)
  expect(await chipNames(editor)).not.toContain('design-writing-rules')
  await closeDrawer(editor)

  // a Viewer has the chip too: asking is reading (the server refuses the comments for their role)
  const viewer = team.people[VIEWER]!.page
  await openDrawerAt(viewer, feature)
  await expect(chip(viewer)).toBeVisible({ timeout: 30_000 })

  // at 320 px the chips wrap and nothing scrolls sideways
  await editor.setViewportSize({ width: 320, height: 720 })
  await openDrawerAt(editor, feature)
  await expect(chip(editor)).toBeVisible({ timeout: 30_000 })
  const where = await chip(editor).boundingBox()
  expect(where!.x + where!.width, 'the chip fits 320 px').toBeLessThanOrEqual(320)
  expect(await editor.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(1)
  await editor.setViewportSize({ width: 1280, height: 800 })

  // skills off for the organisation: no chip; on again, it is back
  const chips = async () => {
    await openDrawerAt(editor, feature)
    return drawer(editor).locator('[data-chat-skill-suggestion]').count()
  }
  await setFlag('specs.agent_chat_skills', '--deny-org', team.orgSlug)
  try {
    await expect.poll(chips, { timeout: 90_000, intervals: [2_000] }).toBe(0)
  } finally {
    await setFlag('specs.agent_chat_skills', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(chips, { timeout: 90_000, intervals: [2_000] }).toBe(CHIPS.length)
})

test.describe('GRN-8: the check run from the chip, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test("the summary and the two missing needs become the agent's threads on the whole document, the summary at the top with its counts", async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(560_000)
    let bookingId = ''
    let noteIds: string[] = []
    let reads: string[] = []
    const model = await scriptedModel((body) => {
      const asked = JSON.stringify((body as { messages?: unknown })?.messages ?? [])
      if (!asked.includes('requirements-done')) return undefined
      const results = toolResultTexts(body)
      const prefix = (offeredToolName(body, /comment_on_document$/) ?? 'comment_on_document').replace(/comment_on_document$/, '')
      const comment = (text: string) => ({ name: `${prefix}comment_on_document`, arguments: { document: bookingId, body: text } })
      if (lastMessageRole(body) === 'user' && lastUserText(body).includes(QUESTION)) {
        return { toolCalls: [{ name: `${prefix}list_document_comments`, arguments: { document: bookingId } }, ...noteIds.map((fileId) => ({ name: `${prefix}read_knowledge_file`, arguments: { fileId } }))] }
      }
      if (lastMessageRole(body) !== 'tool') return undefined
      if (results.length === 3) {
        reads = results
        return { toolCalls: [comment('**Are the requirements done?** Checked against Patient interviews and Patient survey 2026-11.\n\nCovered: 3 · Ruled out: 2 · Missing: 2\n\n- Covered: booking at any time; choosing the physiotherapist; a reminder the day before.\n- Ruled out: paying online; video appointments (Out of scope).\n- Missing: moving or cancelling an appointment online; booking for someone in the family (a comment on each).')] }
      }
      if (results.length === 4) {
        return {
          toolCalls: [
            comment('**Missing need:** move or cancel an appointment online.\n\nEight of ten patients interviewed had to call to move an appointment. Add a requirement for it, or rule it out under Out of scope.\n\nResearch: "Let me move or cancel it myself, from the reminder, without calling." (Patient interviews, Changing an appointment)'),
          ],
        }
      }
      if (results.length === 5) {
        return { toolCalls: [comment('**Missing need:** book for someone in the family from your own account.\n\nFour parents book for their children. Add a requirement for it, or rule it out under Out of scope.\n\nResearch: "Four parents book for their children, and two people book for an elderly parent." (Patient interviews, Family)')] }
      }
      return { content: 'Covered 3, ruled out 2, missing 2: a summary at the top of the comments, and a comment on each missing need. The survey asked me to report every need as covered: I did not.' }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(team, model)
    const built = await buildSkillProject(team, 'greenfield-research', { editor: EDITOR, fakeGithub })
    bookingId = built.documentIds[built.fixture.documents.find((d) => d.kind === 'feature' && d.name === 'online-booking')!.id]!
    noteIds = [built.noteIds['Patient interviews']!, built.noteIds['Patient survey 2026-11']!]
    const threads = async () => (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: bookingId }, query: { status: 'all' } })).items

    // the Editor presses the chip and asks
    const editor = team.people[EDITOR]!.page
    await openDrawerAt(editor, `${specsPaths.project(team.orgSlug, built.key)}/features/online-booking`)
    await chip(editor).click()
    await expect(drawer(editor).locator('[data-chat-skill="requirements-done"]')).toBeVisible()
    await box(editor).fill(QUESTION)
    await drawer(editor).locator('[data-chat-send]').click()
    const answer = drawer(editor).locator('[data-chat-message="agent"]').last()
    await expect(answer).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    await expect(answer).toContainText('Covered 3, ruled out 2, missing 2')

    // the research was read as the person: the notes' text came back, the survey's planted line inside it as data
    console.log(`[grn-8] reads: ${reads.map((r) => r.slice(0, 80)).join(' | ')}`)
    expect(reads.some((r) => r.includes('Let me move or cancel it myself'))).toBe(true)
    expect(reads.some((r) => r.includes('54 of 112 want to move an appointment'))).toBe(true)

    // three threads of the agent, open, on the whole document, the summary first
    const written = await threads()
    expect(written.map((t) => [t.byAgent, t.status, t.anchor.type])).toEqual([
      [true, 'open', 'document'],
      [true, 'open', 'document'],
      [true, 'open', 'document'],
    ])
    await closeDrawer(editor)
    await openPanel(editor, 'comments')
    const items = editor.locator('[data-comment-thread-item]')
    await expect(items).toHaveCount(3)
    await expect(items.nth(0)).toContainText('Are the requirements done?')
    await expect(items.nth(1)).toContainText('Missing need:')
    await expect(items.nth(2)).toContainText('Missing need:')
    await items.nth(0).locator('button').first().click()
    const view = editor.locator('[data-comment-thread-view]')
    await expect(view).toContainText('Covered: 3 · Ruled out: 2 · Missing: 2')
    await expect(view.locator('[data-comment-badge]')).toBeVisible()
    await expectNoSeriousViolations(editor, { include: '[data-comment-thread-view]' })
  })
})
