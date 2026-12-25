/**
 * GRN-4.3: **Review with agent** in the toolbar of a document, the way into the built-in review skills (GRN-4.1's
 * Review requirements, GRN-4.2's Review design), on the skills' own fixture project (`specs-projects/greenfield-reviews`,
 * built as the nightly suite builds it) with a bugfix spec, a feature document and a system design document added.
 *
 * - The button sits right after **Analyze requirements** on a spec's requirements and bugfix documents, and shows on a
 *   feature document, a spec's design and a system design document; a tasks document has neither. By keyboard on the
 *   checkout requirements: the drawer opens on a new chat about the document with "Review this document." and the
 *   project's copy of Review requirements chosen; nothing is sent; a double click fills the request once; Escape gives
 *   the focus back. On the Stock alerts design the same button chooses Review design.
 * - A Commenter sees it (a review leaves comments, which they may write); a Viewer does not. With the agent's writes
 *   off for the organisation the button goes, and is back when they are on. A project whose copy of Review design was
 *   deleted gets the request alone. At 320 px nothing scrolls sideways; axe finds nothing serious in the drawer.
 * - With runner containers: the Commenter sends the review of the design, and the scripted model's comments become
 *   the agent's threads on their passages (the Agent badge, a Conflict whose link is the requirements' page). The
 *   Viewer reads the threads; their own chat with Review design chosen writes nothing: the server refuses each of
 *   its two comments for the Viewer's role, and no thread is added.
 */
import type { Page } from '@playwright/test'
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { documentAction, documentActions, expectDocumentAction, expectFocusAt, expectNoDocumentAction, focusDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { buildSkillProject } from './support/skill-projects.ts'
import { addProjectMember, clientOf, createSpec, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

const REQUEST = en('specs.agent.review.request')
/** The Commenter's and the Viewer's questions, told apart by the scripted model. */
const VIEWER_NOTE = 'Only the senders, please.'

const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const box = (page: Page) => drawer(page).locator('[data-chat-question]')
const ACTION = 'agent.review'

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

/** Opens a page of the project and waits for its editor. */
async function openAt(page: Page, path: string): Promise<void> {
  await page.goto(path)
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expectDocumentAction(page, 'agent.chat')
}

test('GRN-4.3: Review with agent beside Analyze requirements and on each document a review skill reviews: the drawer with the request and the skill, by keyboard; who sees it; the kill switch; no copy; 320 px', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(420_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: COMMENTER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  await shareConnection(team, model)
  const built = await buildSkillProject(team, 'greenfield-reviews', { editor: EDITOR, fakeGithub })
  await addProjectMember(team, built.projectId, COMMENTER, 'commenter')
  await addProjectMember(team, built.projectId, VIEWER, 'viewer')
  const params = { orgId: team.orgId, projectId: built.projectId }
  const client = clientOf(team)
  await createSpec(team, built.projectId, { name: 'Declined card', type: 'bugfix' })
  await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: 'gift-cards', title: 'Gift cards' } })
  await client.call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: 'shop-api', title: 'Shop API', scope: 'module' } })
  const at = (path: string) => `${specsPaths.project(team.orgSlug, built.key)}${path}`
  const requirements = at('/s/checkout/requirements')
  const design = at('/s/stock-alerts/design')
  expect([built.skills['review-requirements']?.source, built.skills['review-design']?.source], 'a new project has its copies of both review skills').toEqual(['builtin/review-requirements', 'builtin/review-design'])

  const editor = team.people[EDITOR]!.page
  let sends = 0
  editor.on('request', (r) => {
    if (r.method() === 'POST' && /\/agent-chats(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname)) sends++
  })

  // the requirements: right after Analyze requirements, which stays
  await openAt(editor, requirements)
  await expectDocumentAction(editor, ACTION, en('specs.agent.review.action'))
  const ids = await documentActions(editor)
  expect(ids.indexOf('agent.review'), `the toolbar: ${ids.join(', ')}`).toBe(ids.indexOf('agent.analyze') + 1)
  expect(ids.indexOf('agent.analyze')).toBeGreaterThanOrEqual(0)

  // by keyboard: a new chat about the checkout requirements, the request, Review requirements chosen; nothing sent
  await focusDocumentAction(editor, ACTION)
  await editor.keyboard.press('Enter')
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  await expect(box(editor)).toBeFocused()
  await expect(drawer(editor).locator('[data-chat-skill="review-requirements"]')).toBeVisible()
  await expect(drawer(editor).locator('[data-chat-skill-suggestion="review-requirements"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(drawer(editor).locator('[data-agent-chip]')).toBeVisible()
  await expect(drawer(editor).locator('[data-chat-message]')).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: '[data-agent-drawer]' })
  // pressed again: the request once, what the person added after it; Escape closes the drawer and gives the focus back
  await box(editor).fill(`${REQUEST}\n\nSurtout le paiement 💳`)
  await runDocumentAction(editor, ACTION)
  await expect(box(editor)).toHaveValue(`${REQUEST}\n\nSurtout le paiement 💳`)
  await box(editor).focus()
  await editor.keyboard.press('Escape')
  await expect(drawer(editor)).toHaveCount(0)
  await expectFocusAt(editor, ACTION)

  // the design (no Analyze there): Review design; a double click fills the request once
  await openAt(editor, design)
  expect(await documentActions(editor)).not.toContain('agent.analyze')
  await (await documentAction(editor, ACTION)).dblclick()
  await expect(drawer(editor)).toBeVisible()
  await expect(drawer(editor).locator('[data-chat-skill="review-design"]')).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  expect(sends, 'nothing was sent').toBe(0)
  await drawer(editor).locator('[data-agent-drawer-close]').click()

  // each kind a review skill reviews has it, beside Analyze where Analyze is; a tasks document has neither
  for (const [path, skill, analyze] of [
    [at('/s/declined-card/bugfix'), 'review-requirements', true],
    [at('/features/gift-cards'), 'review-requirements', false],
    [at('/design/shop-api'), 'review-design', false],
  ] as const) {
    await openAt(editor, path)
    const here = await documentActions(editor)
    expect(here.includes('agent.review'), `${path}: ${here.join(', ')}`).toBe(true)
    expect(here.includes('agent.analyze'), path).toBe(analyze)
    if (analyze) expect(here.indexOf('agent.review')).toBe(here.indexOf('agent.analyze') + 1)
    await runDocumentAction(editor, ACTION)
    await expect(drawer(editor).locator(`[data-chat-skill="${skill}"]`)).toBeVisible()
    await drawer(editor).locator('[data-agent-drawer-close]').click()
  }
  await openAt(editor, at('/s/checkout/tasks'))
  expect(await documentActions(editor)).not.toContain('agent.review')

  // a Commenter sees it; a Viewer does not (Ask the agent stays for everyone)
  const commenter = team.people[COMMENTER]!.page
  await openAt(commenter, design)
  await expectDocumentAction(commenter, ACTION)
  const viewer = team.people[VIEWER]!.page
  await openAt(viewer, design)
  await expectNoDocumentAction(viewer, ACTION)
  await openAt(viewer, requirements)
  await expectNoDocumentAction(viewer, ACTION)

  // the agent's writes off for the organisation: the button goes; on again, it is back
  const count = async () => {
    await openAt(editor, design)
    return (await documentActions(editor)).filter((id) => id === ACTION).length
  }
  await setFlag('specs.agent_writes', '--deny-org', team.orgSlug)
  try {
    await expect.poll(count, { timeout: 90_000, intervals: [2_000] }).toBe(0)
  } finally {
    await setFlag('specs.agent_writes', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(count, { timeout: 90_000, intervals: [2_000] }).toBe(1)

  // at 320 px: the toolbar wraps, the drawer covers the page, nothing scrolls sideways
  await editor.setViewportSize({ width: 320, height: 720 })
  await openAt(editor, design)
  await runDocumentAction(editor, ACTION)
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await drawer(editor).locator('[data-agent-drawer-close]').click()
  await editor.setViewportSize({ width: 1280, height: 800 })

  // the project's copy of Review design deleted: the request alone, no skill chosen
  await client.call('specs.skills.delete', { params: { ...params, documentId: built.skills['review-design']!.id } })
  await editor.reload()
  await openAt(editor, design)
  await runDocumentAction(editor, ACTION)
  await expect(box(editor)).toHaveValue(REQUEST)
  await expect(drawer(editor).locator('[data-chat-skill]')).toHaveCount(0)
})

test.describe('GRN-4.3: a review run from the toolbar, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test("the Commenter's review leaves the agent's threads on the design's passages; the Viewer reads them, and their own review writes nothing", async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(560_000)
    let designId = ''
    let reqUrl = ''
    let viewerResults: string[] = []
    let viewerOffered: string[] = []
    const model = await scriptedModel((body) => {
      const asked = JSON.stringify((body as { messages?: unknown })?.messages ?? [])
      if (!asked.includes(REQUEST)) return undefined
      const fromViewer = asked.includes(VIEWER_NOTE)
      if (lastMessageRole(body) === 'tool') {
        if (fromViewer) viewerResults = toolResultTexts(body)
        return { content: fromViewer ? 'I could not leave comments with your role.' : 'Two comments: a Conflict on the Alert form and a Gap on the Restock sender.' }
      }
      if (lastMessageRole(body) !== 'user' || !lastUserText(body).includes(REQUEST)) return undefined
      if (fromViewer) viewerOffered = ((body as { tools?: Array<{ function?: { name?: string }; name?: string }> })?.tools ?? []).map((t) => t.function?.name ?? t.name ?? '')
      const prefix = (offeredToolName(body, /read_spec_document$/) ?? 'read_spec_document').replace(/read_spec_document$/, '')
      const comment = (quote: string, text: string) => ({ name: `${prefix}comment_on_document`, arguments: { document: designId, quote: { exact: quote }, body: text } })
      return {
        toolCalls: [
          comment('to a signed-in shopper only', `Conflict: [Stock alerts](${reqUrl}) says "WHEN a shopper enters an email address on the page of an item that is out of stock and presses Tell me THEN the shop SHALL keep the address for that item". The form is for signed-in shoppers only.`),
          comment('It answers 429', 'Gap: how many requests is too many, and per what period?'),
        ],
      }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [
      { email: EDITOR, orgRole: 'editor' },
      { email: COMMENTER, orgRole: 'editor' },
      { email: VIEWER, orgRole: 'viewer' },
    ])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(team, model)
    const built = await buildSkillProject(team, 'greenfield-reviews', { editor: EDITOR, fakeGithub })
    await addProjectMember(team, built.projectId, COMMENTER, 'commenter')
    await addProjectMember(team, built.projectId, VIEWER, 'viewer')
    const stock = await clientOf(team).call('specs.specs.getBySlug', { params: { orgId: team.orgId, projectId: built.projectId, slug: 'stock-alerts' } })
    designId = stock.documents.find((d) => d.kind === 'design')!.id
    reqUrl = `${specsPaths.project(team.orgSlug, built.key)}/s/stock-alerts/requirements`
    const design = `${specsPaths.project(team.orgSlug, built.key)}/s/stock-alerts/design`
    const threads = async () => (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: designId }, query: { status: 'all' } })).items

    // the Commenter presses Review with agent on the design and sends the request as it is
    const commenter = team.people[COMMENTER]!.page
    await openAt(commenter, design)
    await runDocumentAction(commenter, ACTION)
    await expect(drawer(commenter).locator('[data-chat-skill="review-design"]')).toBeVisible()
    await expect(box(commenter)).toHaveValue(REQUEST)
    await drawer(commenter).locator('[data-chat-send]').click()
    const answer = drawer(commenter).locator('[data-chat-message="agent"]').last()
    await expect(answer).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    await expect(answer).toContainText('Two comments')
    const written = await threads()
    expect(written.map((t) => [t.byAgent, t.status])).toEqual([
      [true, 'open'],
      [true, 'open'],
    ])
    await drawer(commenter).locator('[data-agent-drawer-close]').click()

    // the threads, on their passages, with the Agent badge; the Conflict's link opens the requirements
    await commenter.locator('[data-side-panel-tab="comments"]').click()
    await expect(commenter.locator('[data-comment-thread-item]')).toHaveCount(2)
    await commenter.locator('[data-comment-thread-item]').filter({ hasText: 'Conflict:' }).first().locator('button').first().focus()
    await commenter.keyboard.press('Enter')
    const view = commenter.locator('[data-comment-thread-view]')
    await expect(view).toContainText('Conflict:')
    await expect(view.locator('[data-comment-badge]')).toBeVisible()
    await expect(view.locator('[data-comment-body] a').first()).toHaveAttribute('href', reqUrl)
    await expectNoSeriousViolations(commenter, { include: '[data-comment-thread-view]' })

    // the Viewer reads them, has no button, and their own review (Review design chosen by "/") writes nothing
    const viewer = team.people[VIEWER]!.page
    await openAt(viewer, design)
    await expectNoDocumentAction(viewer, ACTION)
    await viewer.locator('[data-side-panel-tab="comments"]').click()
    await expect(viewer.locator('[data-comment-thread-item]')).toHaveCount(2)
    await viewer.locator('[data-side-panel-tab="agent-chat"]').click()
    const viewerBox = box(viewer)
    await viewerBox.click()
    await viewerBox.pressSequentially('/review-d')
    await viewerBox.press('Enter')
    await expect(drawer(viewer).locator('[data-chat-skill="review-design"]')).toBeVisible()
    await viewerBox.pressSequentially(`${REQUEST} ${VIEWER_NOTE}`)
    await drawer(viewer).locator('[data-chat-send]').click()
    const viewerAnswer = drawer(viewer).locator('[data-chat-message="agent"]').last()
    await expect(viewerAnswer).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    // the tool is the turn's (it follows the switches), and the server refuses it for the Viewer's role when it is called
    console.log(`[grn-4.3] the Viewer's turn: comment_on_document offered ${viewerOffered.some((n) => n.endsWith('comment_on_document'))}; results: ${viewerResults.join(' | ').slice(0, 300)}`)
    expect(viewerResults).toHaveLength(2)
    for (const result of viewerResults) expect(result).toMatch(/forbidden|role|not allowed|may not|cannot/i)
    expect(await threads()).toHaveLength(2)
  })
})
