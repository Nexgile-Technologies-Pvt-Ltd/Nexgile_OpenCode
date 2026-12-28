/**
 * SYNC-4 (#744): **Fix design from drift** in the browser, on the skill's own fixture (`specs-projects/
 * brownfield-drift-fixes`: the Greeting API design says 60 requests a minute and `Retry-After: 60`, the code 120 and
 * 30, with two open drift comments, a teammate's question and a resolved drift comment).
 *
 * - **The agent's run** (runner containers: `NEXGILE_DEV_RUNNERS=provider`; skipped without them), with a scripted model
 *   that does what the skill says (`packages/spec-model/src/skills/builtin/fix-design-from-drift.md`): the chat on the
 *   design with the skill chosen suggests one edit for each drift comment, each answering its thread through the real
 *   MCP tool; the threads stay open until a person decides. In the Suggestions tab each says "Accepting it resolves
 *   the comment it answers."; **Open the comment** (by keyboard) opens its thread in the Comments tab. Accepting the
 *   first resolves its thread with the note naming the change; rejecting the second leaves its thread open. A thread
 *   that is not an open one of the design (the resolved drift comment) is refused `invalid_input` with what to do.
 * - **Corner cases** (no runner needed; the suggestions are made over REST as the API's callers make them): a Viewer
 *   reads the line and opens the comment but has no Accept; a person of another organisation gets 404; a double click
 *   on Accept writes one note; a thread resolved by hand in another tab keeps its resolver; with the kill switch
 *   `specs.suggestion_answers` off a new link is refused 403, the card says the comment stays open, and accepting
 *   leaves it open; at 320 px nothing scrolls sideways; axe finds nothing serious in the panel.
 *
 * Firefox and WebKit did not run here (a Claude Code web session has Chromium alone).
 */
import type { Page } from '@playwright/test'
import type { AgentChatMessage } from '@nexgile/platform-client'
import { lastMessageRole, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel, StartScriptedModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { signInAs } from '../support/people.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { buildSkillProject, type BuiltSkillProject } from './support/skill-projects.ts'
import { addProjectMember, clientOf, expect, HAS_NEW_SCREENS, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'
const TEST_MODEL_KEY = 'e2e-fake-model-key'
const QUESTION = 'Fix this design from its drift comments.'
const RATE_NOTE = 'Resolved: the suggestion that answers this comment was accepted (replace “60 requests” with “120 requests”).'

// ── the scripted model ──────────────────────────────────────────────────────

type Call = [tool: string, args: Record<string, unknown>]
interface Step {
  text?: string
  calls?: Call[]
}

/** How many of the model's steps with tool calls this turn already holds (after the last message of the person). */
function stepInTurn(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string; tool_calls?: unknown[] }> })?.messages ?? []
  const lastUser = messages.map((m) => m?.role).lastIndexOf('user')
  return messages.slice(lastUser + 1).filter((m) => m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0).length
}

/** The tool results of the turn so far, as the model reads them. */
function toolResults(body: unknown): string[] {
  const messages = (body as { messages?: Array<{ role?: string; content?: unknown }> })?.messages ?? []
  const lastUser = messages.map((m) => m?.role).lastIndexOf('user')
  return messages
    .slice(lastUser + 1)
    .filter((m) => m?.role === 'tool')
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
}

async function driftModel(scriptedModel: StartScriptedModel) {
  const script: { turn: Step[]; results: string[] } = { turn: [], results: [] }
  const model = await scriptedModel(
    (body) => {
      if (!JSON.stringify((body as { messages?: unknown })?.messages ?? []).includes(QUESTION)) return undefined
      const at = stepInTurn(body)
      if (at > 0) script.results = toolResults(body)
      const step = script.turn[at]
      if (!step) return { content: lastMessageRole(body) === 'tool' ? 'Done.' : 'Nothing to do.' }
      const calls = (step.calls ?? []).map(([tool, args]) => ({ tool, name: offeredToolName(body, new RegExp(`__${tool}$`)), arguments: args }))
      const missing = calls.filter((c) => !c.name).map((c) => c.tool)
      if (missing.length > 0) return { content: `Not offered: ${missing.join(', ')}` }
      const toolCalls = calls.map((c) => ({ name: c.name!, arguments: c.arguments }))
      return { ...(step.text ? { content: step.text } : {}), ...(toolCalls.length > 0 ? { toolCalls } : {}) }
    },
    { reply: 'ok' },
  )
  return { model, script }
}

/** The organisation's shared AI connection to the model, its default (as the agent chat tests). */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}

/** Runner containers coming and going make Chromium fail requests in flight (as the agent chat tests say). */
function allowNetworkChanges(team: SpecsTeam, ownerGuard: ConsoleGuard): void {
  ownerGuard.allow('net::ERR_NETWORK_CHANGED')
  for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
}

// ── the project ─────────────────────────────────────────────────────────────

interface Drift {
  project: BuiltSkillProject
  design: string
  /** The fixture's threads: the two open drift comments, the teammate's question, the resolved drift comment. */
  rate: string
  retry: string
  question: string
  resolved: string
  path: string
}

async function setUp(team: SpecsTeam, fakeGithub: Parameters<typeof buildSkillProject>[2]['fakeGithub']): Promise<Drift> {
  const project = await buildSkillProject(team, 'brownfield-drift-fixes', { editor: EDITOR, fakeGithub })
  const [rate, retry, question, resolved] = project.threads
  expect(project.threads.map((t) => t.status ?? 'open')).toEqual(['open', 'open', 'open', 'resolved'])
  const design = rate!.documentId
  const spec = (await clientOf(team).call('specs.specs.list', { params: { orgId: team.orgId, projectId: project.projectId }, query: {} })).items.find((s) => s.documents.some((x) => x.id === design))!
  return { project, design, rate: rate!.id, retry: retry!.id, question: question!.id, resolved: resolved!.id, path: specsPaths.spec(team.orgSlug, project.key, spec.slug, 'design') }
}

async function threadOf(team: SpecsTeam, documentId: string, id: string) {
  const { items } = await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })
  return items.find((t) => t.id === id)!
}

async function pendingOn(team: SpecsTeam, documentId: string) {
  return (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
}

async function openDesign(page: Page, path: string): Promise<void> {
  await page.goto(path)
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}

async function suggestionsPanel(page: Page) {
  await openPanel(page, 'suggestions')
  const panel = page.locator('[data-suggestions-panel]')
  await expect(panel).toBeVisible()
  return panel
}

const itemOf = (page: Page, id: string) => page.locator(`[data-suggestions-pending] > li[data-suggestion-id="${id}"]`)

async function untilDone(team: SpecsTeam, email: string, chatId: string, messageId: string): Promise<AgentChatMessage> {
  const client = clientOf(team, team.people[email]!)
  let message!: AgentChatMessage
  await expect
    .poll(
      async () => {
        message = (await client.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId } })).messages.find((m) => m.id === messageId)!
        return message?.status
      },
      { message: 'the answer ends', timeout: 300_000, intervals: [2_000] },
    )
    .not.toBe('streaming')
  expect(message.status, message.errorCode ?? '').toBe('done')
  return message
}

const SUMMARY = [
  '**Suggested:**',
  '- Rate limit: “60 requests a minute” to “120 requests a minute”, answering the drift comment on the rate limit.',
  '- Rate limit: `Retry-After: 60` to `Retry-After: 30`, answering the drift comment on the wait.',
  '',
  '**Not suggested:** none.',
  '',
  'Review each suggestion in the design: accepting one resolves the drift comment it answers; rejecting it leaves the comment open.',
].join('\n')

test.describe('Fix design from drift with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('SYNC-4: the agent answers each drift comment with a suggestion; accepting one resolves its comment with the note, rejecting the other leaves it open', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(600_000)
    const { model, script } = await driftModel(scriptedModel)
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const d = await setUp(team, fakeGithub)
    const skill = d.project.skills['fix-design-from-drift']
    expect(skill?.source, 'the project has its copy of the skill').toBe('builtin/fix-design-from-drift')

    script.turn = [
      { calls: [['read_skill', { project: d.project.key, skill: 'design-writing-rules' }], ['read_spec_document', { document: d.design }], ['list_document_comments', { document: d.design }]] },
      // the resolved drift comment cannot be answered: the tool says what to do instead
      { calls: [['suggest_spec_change', { document: d.design, kind: 'replace', quote: { exact: 'kept for 7 days' }, text: 'kept for 7 days', note: 'Source: src/log.ts', answersThread: d.resolved }]] },
      {
        calls: [
          ['suggest_spec_change', { document: d.design, kind: 'replace', quote: { exact: '60 requests' }, text: '120 requests', note: '`REQUESTS_PER_MINUTE` in src/rate-limit.ts is 120. Source: commit 7c2e9a4, src/rate-limit.ts', answersThread: d.rate }],
          ['suggest_spec_change', { document: d.design, kind: 'replace', quote: { exact: 'Retry-After: 60' }, text: 'Retry-After: 30', note: '`RETRY_AFTER_SECONDS` in src/rate-limit.ts is 30. Source: commit 7c2e9a4, src/rate-limit.ts', answersThread: d.retry }],
        ],
      },
      { text: SUMMARY },
    ]
    const client = clientOf(team, team.people[EDITOR]!)
    const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: d.project.projectId }, body: { context: { documentId: d.design } } }, { idempotencyKey: crypto.randomUUID() })
    const sent = await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: QUESTION, skillId: skill!.id } }, { idempotencyKey: crypto.randomUUID() })
    await untilDone(team, EDITOR, chat.id, sent.messageId)
    // the refusal the model read for the resolved thread, then the two suggestions' answers
    const refused = script.results.find((r) => r.includes('answersThread:'))
    expect(refused, script.results.join('\n---\n')).toContain('is a resolved thread: only an open thread can be answered')
    expect(refused).toContain('suggest the change without answersThread')
    expect(script.results.filter((r) => r.includes('accepting it resolves the comment thread'))).toHaveLength(2)

    const pending = await pendingOn(team, d.design)
    expect(pending.map((s) => ({ source: s.source, after: s.afterText, answers: s.answersThreadId })).sort((a, b) => a.after.localeCompare(b.after))).toEqual([
      { source: 'agent', after: '120 requests', answers: d.rate },
      { source: 'agent', after: 'Retry-After: 30', answers: d.retry },
    ])
    // nothing resolved until a person decides
    for (const id of [d.rate, d.retry, d.question]) expect((await threadOf(team, d.design, id)).status).toBe('open')
    const rateSuggestion = pending.find((s) => s.answersThreadId === d.rate)!
    const retrySuggestion = pending.find((s) => s.answersThreadId === d.retry)!

    const page = team.people[EDITOR]!.page
    await page.setViewportSize({ width: 1280, height: 900 })
    await openDesign(page, d.path)
    const panel = await suggestionsPanel(page)
    const first = itemOf(page, rateSuggestion.id)
    await expect(first.locator('[data-suggestion-answers]')).toContainText(en('specs.suggestions.panel.answersComment'))
    await expect(itemOf(page, retrySuggestion.id).locator('[data-suggestion-answers]')).toHaveAttribute('data-suggestion-answers', d.retry)
    await expectNoSeriousViolations(page, { include: '[data-suggestions-panel]' })
    // Open the comment, by keyboard: the thread opens in the Comments tab
    await first.locator('[data-suggestion-open-comment]').focus()
    await page.keyboard.press('Enter')
    await expect(page.locator(`[data-comment-thread-view="${d.rate}"]`)).toBeVisible()
    await expect(page.locator(`[data-comment-thread-view="${d.rate}"]`)).toContainText('Source: commit 7c2e9a4, src/rate-limit.ts')

    // accept the first: its comment is resolved with the note; the second is rejected and its comment stays open
    await suggestionsPanel(page)
    await first.locator('[data-suggestion-accept]').click()
    await expect.poll(async () => (await threadOf(team, d.design, d.rate)).status, { timeout: 15_000 }).toBe('resolved')
    const resolved = await threadOf(team, d.design, d.rate)
    expect(resolved.resolvedBy).toBe(team.people[EDITOR]!.userId)
    expect(resolved.comments.map((c) => c.body).at(-1)).toBe(RATE_NOTE)
    await itemOf(page, retrySuggestion.id).locator('[data-suggestion-reject]').click()
    await expect.poll(async () => (await pendingOn(team, d.design)).length, { timeout: 15_000 }).toBe(0)
    expect((await threadOf(team, d.design, d.retry)).status).toBe('open')
    // the comment says that it was not taken
    expect((await threadOf(team, d.design, d.retry)).comments.map((c) => c.body).slice(1)).toEqual(['Still open: the suggestion that answers this comment was rejected (replace “Retry-After: 60” with “Retry-After: 30”).'])
    expect((await threadOf(team, d.design, d.question)).status).toBe('open')
    // the Comments tab shows the resolved thread with the note
    await openPanel(page, 'comments')
    await expect(page.locator(`[data-comment-thread-item="${d.rate}"]`)).toHaveCount(0)
    await page.locator('[data-comments-filter="resolved"]').click()
    await page.locator(`[data-comment-thread-item="${d.rate}"] button`).click()
    await expect(page.locator(`[data-comment-thread-view="${d.rate}"]`)).toContainText(RATE_NOTE)
    // on the new screens the comments and the suggestions stand in one tab
    if (!HAS_NEW_SCREENS) await expect(panel).toBeHidden()
  })
})

test('SYNC-4 corner cases: Viewer and another organisation, a double click, a thread resolved in another tab, the kill switch, 320 px', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const d = await setUp(team, fakeGithub)
  await addProjectMember(team, d.project.projectId, VIEWER, 'viewer')
  const editorClient = clientOf(team, team.people[EDITOR]!)
  const suggest = (exact: string, text: string, answersThreadId: string) =>
    editorClient.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: d.design }, body: { kind: 'replace', anchor: { quote: { exact } }, text, note: 'Matches src/rate-limit.ts 🚦', answersThreadId } })
  const rate = await suggest('60 requests', '120 requests', d.rate)
  const retry = await suggest('Retry-After: 60', 'Retry-After: 30', d.retry)

  // a Viewer reads the line and opens the comment, with no Accept
  const viewer = team.people[VIEWER]!.page
  await openDesign(viewer, d.path)
  await suggestionsPanel(viewer)
  await expect(itemOf(viewer, rate.id).locator('[data-suggestion-answers]')).toContainText(en('specs.suggestions.panel.answersComment'))
  await expect(itemOf(viewer, rate.id).locator('[data-suggestion-accept]')).toHaveCount(0)
  await itemOf(viewer, rate.id).locator('[data-suggestion-open-comment]').click()
  await expect(viewer.locator(`[data-comment-thread-view="${d.rate}"]`)).toBeVisible()
  // a Viewer cannot make one over REST; a person of another organisation does not find it
  const refusedCode = async (call: () => Promise<unknown>) => {
    try {
      await call()
      return 'made'
    } catch (err) {
      return (err as { code?: string }).code ?? String(err)
    }
  }
  expect(
    await refusedCode(() =>
      clientOf(team, team.people[VIEWER]!).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: d.design }, body: { kind: 'replace', anchor: { quote: { exact: '60 requests' } }, text: '90 requests', answersThreadId: d.rate } }),
    ),
  ).toBe('forbidden')
  const outsiderContext = await browser.newContext()
  try {
    const outsider = await outsiderContext.newPage()
    await signInAs(outsider, OUTSIDER)
    expect(await refusedCode(() => clientOf(team, outsider).call('specs.suggestions.get', { params: { orgId: team.orgId, suggestionId: rate.id } }))).toBe('not_found')
  } finally {
    await outsiderContext.close()
  }

  // the owner resolves the second comment by hand in another tab; the editor then accepts its suggestion: the owner stays the resolver
  await clientOf(team).call('specs.comments.resolve', { params: { orgId: team.orgId, threadId: d.retry } })
  const editor = team.people[EDITOR]!.page
  await editor.setViewportSize({ width: 320, height: 720 })
  await openDesign(editor, d.path)
  await suggestionsPanel(editor)
  // 320 px: nothing scrolls sideways, the line wraps, the button is reachable
  expect(await editor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  // the side panel is under the document there: scrolled to, the card and its button fit the width
  const openComment = itemOf(editor, rate.id).locator('[data-suggestion-open-comment]')
  await openComment.scrollIntoViewIfNeeded()
  await expect(openComment).toBeInViewport()
  for (const box of [await itemOf(editor, rate.id).boundingBox(), await openComment.boundingBox()]) expect(box!.x + box!.width).toBeLessThanOrEqual(321)
  await expectNoSeriousViolations(editor, { include: '[data-suggestions-panel]' })
  await itemOf(editor, retry.id).locator('[data-suggestion-accept]').click()
  await expect.poll(async () => (await pendingOn(team, d.design)).map((s) => s.id), { timeout: 15_000 }).toEqual([rate.id])
  const byHand = await threadOf(team, d.design, d.retry)
  expect({ status: byHand.status, resolvedBy: byHand.resolvedBy, comments: byHand.comments.length }).toEqual({ status: 'resolved', resolvedBy: team.owner.userId, comments: 1 })

  // a double click on Accept decides once and writes one note
  await itemOf(editor, rate.id).locator('[data-suggestion-accept]').dblclick()
  await expect.poll(async () => (await threadOf(team, d.design, d.rate)).status, { timeout: 15_000 }).toBe('resolved')
  const accepted = await threadOf(team, d.design, d.rate)
  expect(accepted.comments.map((c) => c.body)).toEqual([d.project.threads[0]!.body, RATE_NOTE])
  await editor.setViewportSize({ width: 1280, height: 900 })

  // the kill switch: a new link is refused, the card says the comment stays open, accepting leaves it open (the wait
  // reads 30 since its suggestion was accepted)
  await clientOf(team).call('specs.comments.reopen', { params: { orgId: team.orgId, threadId: d.retry } })
  const plain = await editorClient.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: d.design }, body: { kind: 'replace', anchor: { quote: { exact: 'Retry-After: 30' } }, text: 'Retry-After: 45', answersThreadId: d.retry } })
  await setFlag('specs.suggestion_answers', '--deny-org', team.orgSlug)
  try {
    // the API reads the switch again within its refresh: once it says off, a new link is refused and nothing is made
    await expect.poll(async () => (await editorClient.call('flags.org', { params: { orgId: team.orgId } })).flags['specs.suggestion_answers'], { timeout: 90_000, intervals: [2_000] }).toBe(false)
    expect(await refusedCode(() => suggest('Each answer', 'Every answer', d.question))).toBe('feature_disabled')
    expect((await pendingOn(team, d.design)).map((s) => s.id)).toEqual([plain.id])
    await openDesign(editor, d.path)
    await suggestionsPanel(editor)
    await expect(itemOf(editor, plain.id).locator('[data-suggestion-answers]')).toContainText(en('specs.suggestions.panel.answersCommentOff'), { timeout: 90_000 })
    await itemOf(editor, plain.id).locator('[data-suggestion-accept]').click()
    await expect.poll(async () => (await pendingOn(team, d.design)).length, { timeout: 15_000 }).toBe(0)
    const left = await threadOf(team, d.design, d.retry)
    expect({ status: left.status, comments: left.comments.length }).toEqual({ status: 'open', comments: 1 })
  } finally {
    await setFlag('specs.suggestion_answers', '--remove-deny-org', team.orgSlug)
  }
})
