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
 *
 * RVW-3, on the skills' test set (`specs-projects/greenfield-findings`, whose "Basket merge" is the page of the target picture):
 * without an AI connection the drawer says what to do. The review leaves 2 that contradict, 3 that are missing and 2 unclear, each with its
 * kind, its other place and its change in fields and no label in the text; the document stays as it is. After one is called not a problem,
 * two people review at the same moment: nothing is added, and the agent hears the reason. RVW-4: when the words of a finding are others by
 * then, **Write it again** asks the agent for this one, and its new change is taken with one press. A project's own old copy of the skill, which
 * writes labels, still gets kinds. What a model calls wrongly, or about a document that the person may not read, is refused and leaves nothing.
 * A clean document gets no comment.
 */
import type { Page } from '@playwright/test'
import { scoreFindings, PLANTED_FINDINGS } from '@nexgile/spec-model/skills/examples/review-findings'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { documentAction, documentActions, expectDocumentAction, expectFocusAt, expectNoDocumentAction, focusDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { bar, cards, nobodyAcceptsAtOnce } from './support/findings.ts'
import { buildSkillProject, type BuiltSkillProject } from './support/skill-projects.ts'
import { seedDocument, selectText, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { commentsBeside, openPanel, showTab } from './support/side-panel.ts'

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

/** Closes the agent's drawer; on a page of the new screens (PGE-3) it is a tab of the panel, which has no such button. */
async function closeDrawer(page: Page): Promise<void> {
  const close = drawer(page).locator('[data-agent-drawer-close]')
  if (await close.isVisible()) await close.click()
  else await showTab(page, 'comments')
}

/** Opens a page of the project and waits for its editor. */
async function openAt(page: Page, path: string): Promise<void> {
  await page.goto(path)
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await commentsBeside(page)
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
  await closeDrawer(editor)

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
    await closeDrawer(editor)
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
  await closeDrawer(editor)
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
    await closeDrawer(commenter)

    // the threads, on their passages, with the Agent badge; the Conflict's link opens the requirements
    await openPanel(commenter, 'comments')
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
    await openPanel(viewer, 'comments')
    await expect(viewer.locator('[data-comment-thread-item]')).toHaveCount(2)
    await openPanel(viewer, 'agent-chat')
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

/** How often the model answered since the person's last message. */
function answersSoFar(body: unknown): number {
  const roles = ((body as { messages?: Array<{ role?: string }> }).messages ?? []).map((m) => m.role)
  return roles.slice(roles.lastIndexOf('user') + 1).filter((role) => role === 'assistant').length
}

/** A tool call of the scripted model, by the tool's own name: the runner offers it with its server's name in front. */
type Call = { name: string; arguments: Record<string, unknown> }
const offeredAs = (body: unknown, call: Call) => ({ ...call, name: offeredToolName(body, new RegExp(`${call.name}$`)) ?? call.name })

/** The comments that the skill says to write on the planted findings of a document of the test set. */
function commentsOnPlanted(built: BuiltSkillProject, at: string): Call[] {
  const idOf = (place: string) => {
    const [spec, kind] = place.split('/')
    return built.documentIds[built.fixture.documents.find((d) => (kind ? d.spec?.slug === spec && d.kind === kind : d.kind === place))!.id]!
  }
  return PLANTED_FINDINGS.filter((f) => f.document === at).map((f) => ({
    name: 'comment_on_document',
    arguments: {
      document: idOf(at),
      quote: { exact: f.passages[0]! },
      kind: f.kind,
      body: f.says,
      ...(f.other?.document ? { other: { documentId: idOf(f.other.document), ...(f.other.anchor ? { anchor: f.other.anchor } : {}), quote: f.other.quote } } : {}),
      ...(f.offer ? { offer: { change: f.offer.change, text: f.offer.text, label: f.offer.label } } : {}),
    },
  }))
}

/** Sends the review of the open document as **Review with agent** writes it, and waits for the answer. */
async function review(page: Page, says: string): Promise<void> {
  await runDocumentAction(page, ACTION)
  await expect(box(page)).toHaveValue(REQUEST)
  await drawer(page).locator('[data-chat-send]').click()
  const answer = drawer(page).locator('[data-chat-message="agent"]').last()
  await expect(answer).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
  await expect(answer).toContainText(says)
  await closeDrawer(page)
}

test.describe('RVW-3: the review writes kinds, other places and changes, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')
  const people = [
    { email: EDITOR, orgRole: 'editor' },
    { email: COMMENTER, orgRole: 'editor' },
  ] as const
  const LEFT = 'I left 7 comments: 2 contradict, 3 missing, 2 unclear.'
  const REASON = 'Both numbers are shown, and the customer picks one.'
  // RVW-4: the words that somebody wrote after the review, and the change that the agent offers for them then
  const NOW = 'WHEN the baskets have become one THEN the shop SHALL keep the new basket on this telephone only.'
  const SAVED = 'WHEN the baskets have become one THEN the shop SHALL save the new basket with the account of the customer.'
  const AGAIN = 'I wrote the change again for the words of now.'

  test('the page of the picture gets 2 contradict, 3 missing and 2 unclear; after "Not a problem" a review of two people at once adds nothing', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(900_000)
    let built: BuiltSkillProject | null = null
    const results: string[][] = []
    const asked: string[] = []
    const model = await scriptedModel((body) => {
      if (!built || !offeredToolName(body, /comment_on_document$/)) return undefined
      if (lastUserText(body).includes('does not fit any more')) {
        asked.push(lastUserText(body))
        const [call] = commentsOnPlanted(built, 'basket-merge/requirements').slice(1)
        const again = { ...call!, arguments: { ...call!.arguments, quote: { exact: NOW }, offer: { change: 'replace', text: SAVED, label: 'Save it with the account' } } }
        return answersSoFar(body) === 0 ? { toolCalls: [offeredAs(body, again)] } : { content: AGAIN }
      }
      if (!lastUserText(body).includes(REQUEST)) return undefined
      const document = built.documentIds[built.fixture.documents.find((d) => d.spec?.slug === 'basket-merge')!.id]!
      const step = answersSoFar(body)
      if (step === 0) return { toolCalls: [{ name: 'list_document_comments', arguments: { document } }, { name: 'read_spec_document', arguments: { document } }].map((c) => offeredAs(body, c)) }
      if (step === 1) return { toolCalls: commentsOnPlanted(built, 'basket-merge/requirements').map((c) => offeredAs(body, c)) }
      results.push(toolResultTexts(body))
      return { content: LEFT }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [...people])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await setNewScreens(team, true)
    await nobodyAcceptsAtOnce(team)
    const made = await buildSkillProject(team, 'greenfield-findings', { editor: EDITOR, fakeGithub })
    built = made
    await addProjectMember(team, made.projectId, COMMENTER, 'commenter')
    const documentId = made.documentIds[made.fixture.documents.find((d) => d.spec?.slug === 'basket-merge')!.id]!
    const savedId = made.documentIds[made.fixture.documents.find((d) => d.spec?.slug === 'saved-basket')!.id]!
    const path = `${specsPaths.project(team.orgSlug, made.key)}/s/basket-merge/requirements`
    const threads = async () => (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })).items
    const before = await storedMarkdown(team, documentId)

    // no AI connection yet: the drawer says so, and nothing can be sent
    const editor = team.people[EDITOR]!.page
    await editor.setViewportSize({ width: 1440, height: 900 })
    await openAt(editor, path)
    await runDocumentAction(editor, ACTION)
    await expect(drawer(editor)).toContainText(/AI connection/i)
    await expect(drawer(editor).locator('[data-chat-send]')).toHaveCount(0)
    await closeDrawer(editor)
    await shareConnection(team, model)
    await openAt(editor, path)

    await review(editor, LEFT)
    const written = await threads()
    const planted = PLANTED_FINDINGS.filter((f) => f.document === 'basket-merge/requirements')
    expect(written).toHaveLength(7)
    for (const f of planted) {
      const thread = written.find((t) => t.comments[0]!.body === f.says)
      expect(thread, `${f.id}: its text is stored as it was said, with no label in front`).toBeDefined()
      expect([thread!.kind, thread!.byAgent, thread!.status, thread!.offer?.label ?? null, thread!.offer?.text ?? null]).toEqual([f.kind, true, 'open', f.offer?.label ?? null, f.offer?.text ?? null])
      if (f.other) expect(thread!.other).toMatchObject({ readable: true, name: 'Saved basket', document: { id: savedId, specSlug: 'saved-basket' }, quote: f.other.quote })
      else expect(thread!.other).toBeNull()
    }
    const score = scoreFindings(
      'basket-merge/requirements',
      written.map((t) => ({ quote: t.anchor.type === 'range' ? t.anchor.quote.exact : null, body: t.comments[0]!.body, kind: t.kind })),
    )
    expect([score.found.filter((f) => f.rightKind).length, score.missed.length, score.traps.length, score.others.length]).toEqual([7, 0, 0, 0])
    expect(await storedMarkdown(team, documentId), 'a review changes nothing of the document').toBe(before)

    // the page counts them, and its cards say the problem without a label
    await expect(bar(editor)).toContainText(/2 contradict\s*3 missing\s*2 unclear/i)
    await openPanel(editor, 'comments')
    await expect(cards(editor)).toHaveCount(7)
    await expect(cards(editor).filter({ hasText: /Conflict:|Gap:|Ambiguity:|Duplicate:/ })).toHaveCount(0)
    await expectNoSeriousViolations(editor)

    // a person calls one of them not a problem
    const first = cards(editor).filter({ hasText: planted[0]!.says })
    await first.locator('[data-finding-dismiss]').click()
    await first.getByLabel('Why is it not a problem?').fill(REASON)
    await editor.keyboard.press('Enter')
    await expect(cards(editor)).toHaveCount(6)

    // two people review the page at the same moment
    const commenter = team.people[COMMENTER]!.page
    await openAt(commenter, path)
    results.length = 0
    await Promise.all([review(editor, LEFT), review(commenter, LEFT)])
    const after = await threads()
    expect(after.map((t) => t.id).sort()).toEqual(written.map((t) => t.id).sort())
    expect(after.filter((t) => t.status === 'open')).toHaveLength(6)
    expect(after.reduce((n, t) => n + t.comments.length, 0), 'seven findings and one reason').toBe(8)
    expect(results).toHaveLength(2)
    for (const [comments, , ...answers] of results) {
      // read before the first comment: the six open ones, and the one that is not a problem with its reason
      expect(comments).toContain(REASON)
      expect(answers).toHaveLength(7)
      expect(answers[0]).toContain(REASON)
    }
    await openPanel(commenter, 'comments')
    await expect(cards(commenter)).toHaveCount(6)

    // RVW-4: the words of one were changed since, so its change is not put there: the agent is asked for this one finding
    const clash = written.find((t) => t.offer?.label === 'Save it with the account')!
    const card = editor.locator(`[data-finding-card="${clash.id}"]`)
    await expect(card.locator('[data-offer-main]')).toHaveText('Save it with the account')
    await selectText(editor, 'on this device only')
    await editor.keyboard.type('on this telephone only')
    await card.locator('[data-offer-again]').click({ timeout: 30_000 })
    await expect(box(editor)).toHaveValue(/does not fit any more[^]*on this device only[^]*on this telephone only/)
    expect(asked, 'nothing is sent before the person sends it').toEqual([])
    await untilStored(team, documentId, (markdown) => markdown.includes('on this telephone only'), 'the other words')
    await drawer(editor).locator('[data-chat-send]').click()
    const answer = drawer(editor).locator('[data-chat-message="agent"]').last()
    await expect(answer).toContainText(AGAIN, { timeout: 420_000 })
    await closeDrawer(editor)
    // the same finding has the new change: taken and accepted it is in the text, from the agent and by this person
    await card.locator('[data-offer-main]').click({ timeout: 15_000 })
    await card.locator('[data-offer-accept]').click()
    await expect(card).toHaveCount(0)
    const markdown = await untilStored(team, documentId, (text) => text.includes(SAVED), 'the change that was written again')
    expect(markdown).not.toContain('on this telephone only')
    const { items } = await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })
    expect(items.map((one) => [one.source, one.authorUserId, one.status, one.answersThreadId, one.afterText])).toEqual([['agent', team.people[EDITOR]!.userId, 'accepted', clash.id, SAVED]])
    const settled = (await threads()).find((t) => t.id === clash.id)!
    expect([settled.status, settled.resolvedBy, settled.comments.some((one) => one.body.includes('written again'))]).toEqual(['resolved', team.people[EDITOR]!.userId, true])
    expect((await threads()).length, 'the agent added no other finding').toBe(7)
  })

  test("an old copy of the skill keeps its labels and gets kinds; wrong calls and a page that the person may not read leave nothing; a clean page gets no comment", async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(900_000)
    const OLD = 'Start the body with the label and a colon (our own copy).'
    const NOTHING = 'I found nothing that blocks building.'
    /** The page that is reviewed now (one after the other). */
    let page = ''
    const calls: Record<string, Call[]> = {}
    const results: Record<string, string[]> = {}
    const prompts: Record<string, string> = {}
    const model = await scriptedModel((body) => {
      if (!offeredToolName(body, /comment_on_document$/) || !lastUserText(body).includes(REQUEST)) return undefined
      prompts[page] = allMessagesText(body)
      if (answersSoFar(body) === 0 && calls[page]!.length > 0) return { toolCalls: calls[page]!.map((c) => offeredAs(body, c)) }
      results[page] = toolResultTexts(body)
      return { content: calls[page]!.length > 0 ? 'I am done.' : NOTHING }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [...people])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await setNewScreens(team, true)
    await shareConnection(team, model)
    const built = await buildSkillProject(team, 'greenfield-findings', { editor: EDITOR, fakeGithub })
    const idOf = (slug: string) => built.documentIds[built.fixture.documents.find((d) => d.spec?.slug === slug && d.kind === 'requirements')!.id]!
    const threadsOf = async (documentId: string) => (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })).items
    const [payment, returns, saved] = [idOf('payment'), idOf('returns'), idOf('saved-basket')]
    const comment = (document: string, exact: string, more: Record<string, unknown>): Call => ({ name: 'comment_on_document', arguments: { document, quote: { exact }, ...more } })
    const editor = team.people[EDITOR]!.page
    const reviewed = async (slug: string, says: string) => {
      page = idOf(slug)
      await openAt(editor, `${specsPaths.project(team.orgSlug, built.key)}/s/${slug}/requirements`)
      await review(editor, says)
    }

    // the project changed its copy of the skill, which still says to write labels
    const skill = built.skills['review-requirements']!.id
    await seedDocument(team, skill, `${await storedMarkdown(team, skill)}\n\n${OLD}\n`)
    const PAY = 'WHEN a guest presses Pay THEN the shop SHALL ask them to sign in before it takes the order.'
    const AGAIN = 'WHEN the payment service does not answer THEN the shop SHALL ask it again a few times.'
    calls[payment] = [
      comment(payment, PAY, { body: '**Conflict:** the product page says that guests can order.' }),
      comment(payment, AGAIN, { body: 'Ambiguity: how many times?' }),
      comment(payment, AGAIN, { body: 'Gap: what happens after the last try?' }),
      // the same once more, now with the kind in its field: it is there already
      comment(payment, PAY, { kind: 'contradicts', body: 'The product page says that guests can order.' }),
    ]
    await reviewed('payment', 'I am done.')
    expect(prompts[payment]).toContain(OLD)
    // the calls of one answer run side by side: one of the two that say the same is written, whichever was there first
    expect((await threadsOf(payment)).map((t) => [t.kind, t.comments[0]!.body.replace('**Conflict:** the', 'The')]).sort()).toEqual([
      ['contradicts', 'The product page says that guests can order.'],
      ['missing', 'Gap: what happens after the last try?'],
      ['unclear', 'Ambiguity: how many times?'],
    ])
    await expect(bar(editor)).toContainText(/1 contradicts?\s*1 missing\s*1 unclear/i)

    // what a model calls wrongly, and a page of a project that the person is not in
    const hidden = await createProject(team, { name: 'Board papers', key: 'BOARD', visibility: 'private' })
    const secret = await createSpec(team, hidden.id, { name: 'Sale of the market hall', type: 'feature' })
    const secretId = secret.documents.find((d) => d.kind === 'requirements')!.id
    await seedDocument(team, secretId, '# Sale of the market hall\n\nThe hall is sold in March.\n')
    const place = built.fixture.documents.find((d) => d.spec?.slug === 'returns')!.markdown.match(/^1\. (.+)$/m)![1]!
    const says = 'Another page says something else.'
    const wrong: Record<string, Record<string, unknown>> = {
      'a kind that there is not': { kind: 'banana', body: says },
      'a change without its words': { kind: 'unclear', body: says, offer: { change: 'replace', label: 'Use it' } },
      'a kind of change that there is not': { kind: 'unclear', body: says, offer: { change: 'approve', label: 'Approve', text: 'Approved' } },
      'an empty text': { kind: 'missing', body: '  ' },
      'a text of 200,000 characters': { kind: 'missing', body: 'x'.repeat(200_000) },
      'words that the other page does not have': { kind: 'contradicts', body: says, other: { documentId: saved, quote: 'the shop SHALL sell the hall' } },
      'an id that is none': { kind: 'contradicts', body: says, other: { documentId: 'the-other-page', quote: 'one' } },
      'a page that the person may not read': { kind: 'contradicts', body: says, other: { documentId: secretId, quote: 'The hall is sold in March.' } },
    }
    calls[returns] = [...Object.values(wrong).map((more) => comment(returns, place, more)), comment(returns, 'words that stand nowhere in this page', { kind: 'missing', body: says })]
    await reviewed('returns', 'I am done.')
    expect(results[returns]).toHaveLength(Object.keys(wrong).length + 1)
    for (const [i, name] of [...Object.keys(wrong), 'words that the page does not have'].entries()) {
      const said = results[returns]![i]!
      console.log(`[rvw-3] ${name}: ${said.replace(/\s+/g, ' ').slice(0, 220)}`)
      expect(said, name).toMatch(/validation failed|error|invalid|not_found|not found|must|expected/i)
      expect(said, name).not.toMatch(/Sale of the market hall|sold in March/)
    }
    expect(await threadsOf(returns)).toEqual([])
    expect(await threadsOf(secretId)).toEqual([])
    await expect(bar(editor)).toHaveCount(0)

    // a clean page
    calls[saved] = []
    await reviewed('saved-basket', NOTHING)
    expect(await threadsOf(saved)).toEqual([])
    await expect(bar(editor)).toHaveCount(0)
  })
})
