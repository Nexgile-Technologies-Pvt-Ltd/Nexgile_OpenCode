/**
 * GRN-1 (#670), task GRN-1.3 (#673): **Get started** in the browser, on the local stack with runner containers (the
 * project's agent workspace is a cloud workspace: `NEXGILE_DEV_RUNNERS=provider`; the tests skip without them), with a
 * scripted model that does what the skill says (`packages/spec-model/src/skills/builtin/get-started.md`) and the
 * `greenfield-start` fixture: the Tool library project made with the starter set and two knowledge notes, **Neighbour
 * interviews** and **Pilot plan**.
 *
 * - **The button and the first card** (every browser the run has): the home offers **Start with the agent** to an Editor
 *   and a Commenter, not a Viewer, and fits 320 px; by keyboard, Enter on **Get started** (twice) opens the drawer on one
 *   new chat that asks "Get started" with the skill chosen; the answer names both notes and asks "new product or
 *   existing product?" in a question card; the drawer's progress strip says Product overview. axe on the block, the
 *   drawer and the card.
 * - **The whole journey** (Chromium): the cards answered (a new product, the interview, one feature first); a suggestion
 *   on each of the five product documents and nothing changed until a person accepts (one in the document's panel);
 *   the feature document and the spec created, their requirements accepted and approved by the owner, and they pass the
 *   EARS check; the chat closed after the requirements, the page reloaded (the button has gone: the project has a spec),
 *   and "continue Get started" in a new chat resumes at the design; the design suggested, accepted and approved; the
 *   agent asks the phases and who takes them, a proposal naming a Viewer is refused, and the two proposals (one per
 *   phase, with the people chosen) make the items in new phases Build and Launch, each with its assignee; the strip
 *   follows each step and goes once the run is done. The agent never approves or accepts: no such tool is offered, and
 *   each phase stays unapproved until the owner approves it.
 * - **Without a turn**: words typed in the box, or a project without its copy of the skill, leave "Get started" in the
 *   drawer's box and send nothing; a spec made in another tab takes the button away; each kill switch the button needs
 *   (`specs.agent_workflows`, `specs.agent_chat_skills`) takes it away, and the first the strip too.
 * - **Partly built, partly new** (RPL-4 (#1040), Chromium): the `brownfield-shop` fixture with its repository. The third
 *   answer: each area with the day its code was last changed, a card with one question for each and one for areas without
 *   code; a folder for each area and **Where we stand** in the Product document, accepted there by a person; the home's
 *   **Next steps for each area**: the right step for each, what its button puts in the drawer (nothing sent), Dismiss
 *   and Undo, gone by itself once done; the answers changed in a new chat without a second folder; who sees what, 320 px,
 *   axe, a failed request and the kill switch.
 *
 * Firefox and WebKit run the first test only where the run has them (a Claude Code web session has Chromium alone).
 */
import type { Page } from '@playwright/test'
import type { AgentChatMessage } from '@nexgile/platform-client'
import { lintEarsRequirements, parseRequirementsMd } from '@nexgile/spec-model/ears'
import { lastMessageRole, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel, StartScriptedModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { runnerContainers } from '../support/runners.ts'
import { holds } from '../support/waits.ts'
import { en } from '../support/session-checks.ts'
import { buildSkillProject, type BuiltSkillProject } from './support/skill-projects.ts'
import { storedMarkdown, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createSpec, expect, HAS_NEW_SCREENS, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const ANA = 'editor@acme.test'
const BEN = 'member@acme.test'
const CAL = 'admin@acme.test'
const VIEWER = 'viewer@acme.test'
const TEST_MODEL_KEY = 'e2e-fake-model-key'

const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const chat = (page: Page) => drawer(page).locator('[data-agent-chat]')
const answer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const card = (page: Page) => chat(page).locator('[data-chat-questions]').last()
const strip = (page: Page) => drawer(page).locator('[data-get-started-strip]')
/** What the project's home always has: its features before the new screens, where the person was on them. */
const homeOf = (page: Page) => page.locator(HAS_NEW_SCREENS ? '[data-home-continue]' : '[data-spec-list-section]')
const block = (page: Page) => page.locator('[data-get-started-block]')
const button = (page: Page) => block(page).locator('[data-get-started]')

// ── the scripted model ──────────────────────────────────────────────────────

type Call = [tool: string, args: Record<string, unknown>]
interface Step {
  text?: string
  calls?: Call[]
}

/** How many of the model's steps with tool calls this turn already holds (after the last message of the person). */
function stepInTurn(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string; tool_calls?: unknown[] }> })?.messages ?? []
  const lastUser = messages.map(m => m?.role).lastIndexOf('user')
  return messages.slice(lastUser + 1).filter(m => m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0).length
}

/**
 * The model the test drives: `script.turn` is the turn the test expects next, each step of it the model's message
 * (text, tool calls, or both) at that point of the turn; a turn past its last step ends with a short text.
 */
async function getStartedModel(scriptedModel: StartScriptedModel) {
  /** `read`: the last request's messages, so what the tools answered. */
  const script: { turn: Step[]; offered: Set<string>; requests: number; read: string } = { turn: [], offered: new Set(), requests: 0, read: '' }
  const model = await scriptedModel(body => {
    if (!JSON.stringify((body as { messages?: unknown })?.messages ?? []).includes('Get started')) return undefined
    script.requests++
    script.read = JSON.stringify((body as { messages?: unknown }).messages)
    if (process.env.GRN_DEBUG) console.log(`[grn-debug] step ${stepInTurn(body)} last ${lastMessageRole(body)}: ${JSON.stringify(((body as { messages?: Array<{ role?: string; content?: unknown }> }).messages ?? []).slice(-3).map(m => [m.role, typeof m.content === 'string' ? m.content.slice(0, 300) : JSON.stringify(m.content).slice(0, 300)]))}`)
    for (const t of (body as { tools?: Array<{ function?: { name?: string }; name?: string }> })?.tools ?? []) script.offered.add(t.function?.name ?? t.name ?? '')
    const step = script.turn[stepInTurn(body)]
    if (!step) return { content: lastMessageRole(body) === 'tool' ? 'Done.' : 'Nothing to do.' }
    const calls = (step.calls ?? []).map(([tool, args]) => ({ tool, name: offeredToolName(body, new RegExp(`__${tool}$`)), arguments: args }))
    const missing = calls.filter(c => !c.name).map(c => c.tool)
    if (missing.length > 0 && process.env.GRN_DEBUG) console.log(`[grn-debug] offered: ${[...script.offered].join(' ')}`)
    if (missing.length > 0) return { content: `Not offered: ${missing.join(', ')}` }
    const toolCalls = calls.map(c => ({ name: c.name!, arguments: c.arguments }))
    return { ...(step.text ? { content: step.text } : {}), ...(toolCalls.length > 0 ? { toolCalls } : {}) }
  }, { reply: 'ok' })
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

interface Journey {
  project: BuiltSkillProject
  home: string
  /** The project's documents by `kind/name` (steering/product, product/problem, …). */
  docs: Record<string, string>
}

/** The fixture with Ana and Ben as Editors, Cal as a Commenter and Victor as a Viewer. */
async function setUp(team: SpecsTeam, fakeGithub: Parameters<typeof buildSkillProject>[2]['fakeGithub'], folder = 'greenfield-start'): Promise<Journey> {
  const project = await buildSkillProject(team, folder, { editor: ANA, fakeGithub })
  for (const [email, role] of [[BEN, 'editor'], [CAL, 'commenter'], [VIEWER, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.projectId, email, role)
  const list = (await clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId: project.projectId }, query: {} })).items as Array<{ id: string; kind: string; name: string }>
  return { project, home: specsPaths.project(team.orgSlug, project.key), docs: Object.fromEntries(list.map(d => [`${d.kind}/${d.name}`, d.id])) }
}

/** Each section's line of guidance in italics, and a table's example cells (`cell 1`…), as the harness reads them. */
function guidanceOf(markdown: string): Record<string, string> {
  const out: Record<string, string> = {}
  let heading = ''
  for (const line of markdown.split('\n')) {
    const h = /^## +(.+)$/.exec(line)
    if (h) heading = h[1]!
    else if (heading && /^_.+_$/.test(line) && !out[heading]) out[heading] = line
    else if (/^\| _/.test(line)) for (const [i, cell] of line.split('|').slice(1, -1).entries()) out[`cell ${i + 1}`] = cell.trim()
  }
  return out
}

const PRODUCT_DOCS = ['steering/product', 'product/problem', 'product/users', 'product/measures', 'product/constraints'] as const
const PRODUCT_TEXT: Record<(typeof PRODUCT_DOCS)[number], string> = {
  'steering/product': 'Neighbours on one street lend each other tools, so nobody buys a drill for one hole.',
  'product/problem': 'Lending happens in the street’s group chat: nobody knows who has the ladder.',
  'product/users': 'Lenders, borrowers and the street coordinator, who settles disputes.',
  'product/measures': 'Loans a month',
  'product/constraints': 'A web app that works on a phone; no app store in the first release. 🔧',
}

const OPENING_TEXT = 'I read the two notes of the project: Neighbour interviews (tools bought and used once) and Pilot plan (40 households from March). The five product documents still hold their lines of guidance.'
const NEW_OR_EXISTING: Call = ['ask_questions', { questions: [{ question: 'Is this a new product, or an existing product with code?', options: ['A new product', 'An existing product with code', 'Partly built, partly new'], recommended: 0 }] }]
const INTERVIEW: Call = ['ask_questions', { questions: [{ question: 'Who is the first release for?', options: ['The 40 households of the Elm Street pilot', 'Any street'], recommended: 0, other: true }, { question: 'What stays out of the first release?', options: ['Payments, deposits and ratings', 'Only payments'], recommended: 0, other: true }] }]
const FEATURE_LIST: Call = ['ask_questions', { questions: [{ question: 'Which features should I write first?', options: ['One feature first: Tool catalogue', 'All of the first release’s features'], recommended: 0, other: true }] }]
const GO_ON: Call = ['ask_questions', { questions: [{ question: 'When the requirements are accepted and approved, shall I go on to the design?', options: ['Go on to the design', 'Not yet'], recommended: 0 }] }]
const DESIGN_CARD: Call = ['ask_questions', { questions: [{ question: 'What kind of app is it?', options: ['A web app that works on a phone', 'A mobile app'], recommended: 0, other: true }, { question: 'Which stack should it use?', options: ['TypeScript with a hosted PostgreSQL', 'Python with SQLite'], recommended: 0, other: true }] }]
const WORK_ITEMS_GO: Call = ['ask_questions', { questions: [{ question: 'When the design is accepted and approved, shall I propose the work items?', options: ['Propose the work items', 'Not yet'], recommended: 0 }] }]
const PHASES_CARD: Call = ['ask_questions', { questions: [{ question: 'Which phases does the work go in?', options: ['Two phases: Build, then Launch', 'One phase'], recommended: 0 }, { question: 'Who takes the items of Build?' }, { question: 'Who takes the items of Launch?' }] }]

const FEATURE_MARKDOWN = ['## Overview', '', "The street's tools in one list.", '', '## Terminology', '', '- **Lender**: a household that lists a tool.', '', '## Requirements', '', 'From the spec Tool catalogue once it is done.', '', '## Behaviour and rules', '', 'Only the street sees the catalogue.', '', '## Out of scope', '', 'Borrow requests.', ''].join('\n')
const REQUIREMENTS_MARKDOWN = [
  '## Introduction',
  '',
  "The street's tools in one list, so that neighbours borrow instead of buying.",
  '',
  '## Requirements',
  '',
  '### Requirement 1: List a tool',
  '',
  '**User Story:** As a lender, I want to list a tool I own, so that my neighbours know they can borrow it.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN a lender saves a tool with a name THEN THE catalogue SHALL show the tool to every household of the street.',
  '2. IF a lender saves a tool without a name THEN THE catalogue SHALL show the message "Give the tool a name".',
  '',
].join('\n')

const DESIGN_LINE = 'One page lists the tools of the street from the catalogue table.'

const save = (state: Record<string, unknown>): Call => ['set_workflow_state', { project: 'TOOL', workflow: 'get_started', state }]
const FEATURE = (step: string) => ({ name: 'Tool catalogue', step, spec: 'tool-catalogue', featureDocument: 'tool-catalogue' })

/** Turn 1: read what the project has, name the notes, ask new or existing. */
function openingTurn(j: Journey): Step[] {
  return [
    { calls: [['get_workflow_state', { project: 'TOOL', workflow: 'get_started' }]] },
    { calls: [['list_knowledge_folders', { project: 'TOOL' }]] },
    { calls: [...Object.values(j.project.noteIds).map((fileId): Call => ['read_knowledge_file', { fileId }]), ...PRODUCT_DOCS.map((d): Call => ['read_spec_document', { document: j.docs[d]! }])] },
    // the save before the card, which ends the turn as soon as it shows
    { calls: [save({ step: 'knowledge' })] },
    { text: OPENING_TEXT, calls: [NEW_OR_EXISTING] },
  ]
}

// ── the person's side ───────────────────────────────────────────────────────

/** Chooses option `letter` of each choice question (`q1`, `q2`…), types into the text ones, and submits the card. */
async function answerCard(page: Page, choices: Record<string, string>, texts: Record<string, string> = {}): Promise<void> {
  const c = card(page)
  await expect(c).toHaveAttribute('data-questions-state', 'open', { timeout: 300_000 })
  for (const [q, letter] of Object.entries(choices)) await c.locator(`[data-question-option="${q}:${letter}"] input`).check()
  for (const [q, text] of Object.entries(texts)) await c.locator(`[data-question-text="${q}"]`).fill(text)
  await c.locator('[data-questions-submit]').click()
  await expect(c).toHaveAttribute('data-questions-state', 'answered', { timeout: 30_000 })
}

/** Waits for the open chat's answer to end (`done`). */
async function settled(page: Page, timeout = 300_000): Promise<void> {
  await expect(answer(page)).toHaveAttribute('data-answer-status', 'done', { timeout })
}

async function chatsOf(team: SpecsTeam, email: string, projectId: string) {
  return (await clientOf(team, team.people[email]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId }, query: {} })).items
}

async function messagesOf(team: SpecsTeam, email: string, chatId: string): Promise<AgentChatMessage[]> {
  return (await clientOf(team, team.people[email]!).call('specs.agentChats.get', { params: { orgId: team.orgId, chatId } })).messages
}

async function pendingOf(team: SpecsTeam, documentId: string) {
  return (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items as Array<{ id: string; source: string; afterText: string }>
}

/** Accepts every pending suggestion of the document, as `email`. */
async function acceptAll(team: SpecsTeam, email: string, documentId: string): Promise<number> {
  const list = await pendingOf(team, documentId)
  for (const s of list) await clientOf(team, team.people[email]!).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: s.id } })
  return list.length
}

type PhaseStatus = { phase: string; state: string; revision: number | null; approvals: Array<{ userId: string | null }> }

async function phaseOf(team: SpecsTeam, specId: string, phase: 'requirements' | 'design'): Promise<PhaseStatus> {
  const p = (await clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId } })).phases.find((x: { phase: string }) => x.phase === phase) as PhaseStatus | undefined
  expect(p, `the spec has its ${phase}`).toBeTruthy()
  return p!
}

/** The owner approves the phase (an Editor may not by default; the agent never does). */
async function ownerApproves(team: SpecsTeam, specId: string, phase: 'requirements' | 'design'): Promise<void> {
  const p = await phaseOf(team, specId, phase)
  expect(p.revision, `the ${phase} have a revision`).not.toBeNull()
  await clientOf(team).call('specs.phases.approve', { params: { orgId: team.orgId, specId, phase }, body: { revision: p.revision! } })
  const after = await phaseOf(team, specId, phase)
  expect(after.state).toBe('approved')
  expect(after.approvals.map(a => a.userId), 'approved by the owner alone').toEqual([team.owner.userId])
}

/** The strip's current step (`data-stage` of the item marked `aria-current`), or null when no strip shows. */
async function stripStage(page: Page): Promise<string | null> {
  // read at once: the strip can go between a count and a wait for its step
  const [stage] = await strip(page).locator('[aria-current="step"]').evaluateAll(items => items.map(item => item.getAttribute('data-stage')))
  return stage ?? null
}

test.describe('Get started with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('the button and the first card: offered to an Editor and a Commenter, not a Viewer; Enter twice starts one chat with the skill, which names the notes and asks new or existing; the strip says Product overview', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(480_000)
    const { model, script } = await getStartedModel(scriptedModel)
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: CAL, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const j = await setUp(team, fakeGithub)
    script.turn = openingTurn(j)

    // a Viewer: no block; a Commenter: the block (they may suggest)
    const viewer = team.people[VIEWER]!.page
    await viewer.goto(j.home)
    await expect(homeOf(viewer)).toBeVisible({ timeout: 60_000 })
    await expect(block(viewer)).toHaveCount(0)
    const cal = team.people[CAL]!.page
    await cal.goto(j.home)
    await expect(button(cal)).toBeVisible({ timeout: 60_000 })

    const ana = team.people[ANA]!.page
    await ana.goto(j.home)
    await expect(button(ana)).toHaveText(en(HAS_NEW_SCREENS ? 'specs.agent.getStarted.planButton' : 'specs.agent.getStarted.button'), { timeout: 60_000 })
    // the checklist above, and the menu of the new screens, have a "Get started" of their own: this button's name tells them apart
    const name = en(HAS_NEW_SCREENS ? 'specs.agent.getStarted.planButton' : 'specs.agent.getStarted.buttonLabel')
    await expect(button(ana)).toHaveAccessibleName(name)
    await expect(ana.getByRole('button', { name, exact: true })).toHaveCount(1)
    await expect(block(ana)).toContainText(en(HAS_NEW_SCREENS ? 'specs.agent.getStarted.planTitle' : 'specs.agent.getStarted.title'))
    await expect(block(ana).locator('[data-get-started-resumes]')).toHaveCount(0)
    await expectNoSeriousViolations(ana)

    // 320 px: the block fits the width
    const wide = ana.viewportSize()!
    await ana.setViewportSize({ width: 320, height: 800 })
    const box = await block(ana).boundingBox()
    expect(box!.x + box!.width, 'the block fits 320 px').toBeLessThanOrEqual(320)
    expect(await ana.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    await ana.setViewportSize(wide)

    // by keyboard, twice: one chat, "Get started" with the skill chosen, in the drawer
    await button(ana).focus()
    await ana.keyboard.press('Enter')
    await ana.keyboard.press('Enter')
    await expect(drawer(ana)).toBeVisible()
    await expect(chat(ana).locator('[data-chat-message="person"]').first()).toContainText('Get started', { timeout: 60_000 })
    await settled(ana)
    const chats = await chatsOf(team, ANA, j.project.projectId)
    expect(chats.length, 'one chat for the two presses').toBe(1)
    const [question] = await messagesOf(team, ANA, chats[0]!.id)
    expect(question!.text).toBe(en('specs.agent.getStarted.words'))
    expect(question!.skills?.map(s => s.name)).toEqual(['get-started'])

    // the answer names both notes and asks new or existing in a card
    await expect(answer(ana)).toContainText('Neighbour interviews')
    await expect(answer(ana)).toContainText('Pilot plan')
    await expect(card(ana)).toHaveAttribute('data-questions-state', 'open')
    await expect(card(ana).getByRole('group', { name: '1. Is this a new product, or an existing product with code?' })).toBeVisible()
    // the run was saved at its first step: the strip says Product overview
    await expect.poll(() => stripStage(ana), { timeout: 30_000 }).toBe('overview')
    await expect(strip(ana)).toContainText(en('specs.agent.getStarted.stage.workItems'))
    await expect(block(ana).locator('[data-get-started-resumes]')).toBeVisible({ timeout: 30_000 })
    await expectNoSeriousViolations(ana)

    // 320 px: the drawer's strip wraps within the width
    await ana.setViewportSize({ width: 320, height: 800 })
    await expect(strip(ana)).toBeVisible()
    const stripBox = await strip(ana).boundingBox()
    expect(stripBox!.x + stripBox!.width, 'the strip fits 320 px').toBeLessThanOrEqual(320)
    expect(await strip(ana).evaluate((el) => el.scrollWidth <= el.clientWidth), 'nothing of the strip scrolls sideways').toBe(true)
    await ana.screenshot({ path: test.info().outputPath('strip-320.png') })
    await ana.setViewportSize(wide)

    // a reload keeps the drawer open with the strip; the chat is in its list, and opens on its open card
    await ana.reload()
    await expect(drawer(ana)).toBeVisible({ timeout: 60_000 })
    await expect.poll(() => stripStage(ana), { timeout: 30_000 }).toBe('overview')
    const chats2 = await chatsOf(team, ANA, j.project.projectId)
    expect(chats2.length, 'still one chat').toBe(1)
    await chat(ana).locator(`[data-chat-item="${chats2[0]!.id}"]`).click()
    await expect(card(ana)).toHaveAttribute('data-questions-state', 'open', { timeout: 30_000 })
    console.log(`[grn-1.3] first card: ${script.requests} model request(s)`)
  })

  test('the whole journey with a scripted model: cards answered, suggestions accepted by a person, resumed in a new chat, items created in their phases with their assignees; the agent never approves', async ({ browser, browserName, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.skip(browserName !== 'chromium', 'the journey runs in Chromium; Firefox and WebKit run the button and the first card')
    test.setTimeout(1_500_000)
    const started = Date.now()
    const times: string[] = []
    const lap = (what: string) => times.push(`${what} ${Math.round((Date.now() - started) / 1000)}s`)
    const { model, script } = await getStartedModel(scriptedModel)
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: BEN, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const j = await setUp(team, fakeGithub)
    const projectId = j.project.projectId
    const client = clientOf(team)
    const members = (await client.call('specs.members.list', { params: { orgId: team.orgId, projectId }, query: { limit: 100 } })).items as Array<{ userId: string; displayName: string | null }>
    const anaName = members.find(m => m.userId === userIdOf(team, ANA))!.displayName!
    expect(anaName).toBeTruthy()

    // the five product documents' lines of guidance, before anything is written
    const before: Record<string, string> = {}
    for (const d of PRODUCT_DOCS) before[d] = await storedMarkdown(team, j.docs[d]!)
    const quoteOf = (d: (typeof PRODUCT_DOCS)[number]) => {
      const g = guidanceOf(before[d]!)
      return d === 'product/measures' ? g['cell 1']! : Object.entries(g).find(([k]) => !k.startsWith('cell'))![1]
    }

    // 1. Get started: the notes named, new or existing
    script.turn = openingTurn(j)
    const ana = team.people[ANA]!.page
    await ana.goto(j.home)
    await button(ana).click()
    await settled(ana)
    lap('opening')
    const [first] = await chatsOf(team, ANA, projectId)
    const firstChat = first!.id
    await expect(answer(ana)).toContainText('Neighbour interviews')
    await expect.poll(() => stripStage(ana), { timeout: 30_000 }).toBe('overview')

    // 2. a new product: the interview
    script.turn = [{ calls: [save({ step: 'product', product: 'new' })] }, { text: 'A new product. Two questions the notes do not answer:', calls: [INTERVIEW] }]
    await answerCard(ana, { q1: 'a' })
    await settled(ana)
    lap('interview card')

    // 3. the interview answered: a suggestion on each product document, the feature list
    script.turn = [
      { calls: [...PRODUCT_DOCS.map((d): Call => ['suggest_spec_change', { document: j.docs[d]!, kind: 'replace', quote: { exact: quoteOf(d) }, text: PRODUCT_TEXT[d], note: 'From your answers and the notes.' }]), save({ step: 'features', product: 'new' })] },
      { text: 'I suggested the text of the five product documents: nothing changes until you accept. I recommend one feature first, the Tool catalogue.', calls: [FEATURE_LIST] },
    ]
    await answerCard(ana, { q1: 'a', q2: 'a' })
    await settled(ana)
    lap('product suggestions')
    for (const d of PRODUCT_DOCS) {
      const list = await pendingOf(team, j.docs[d]!)
      expect(list.map(s => [s.source, s.afterText.trim()]), `${d}: one suggestion of the agent`).toEqual([['agent', PRODUCT_TEXT[d]]])
      expect(await storedMarkdown(team, j.docs[d]!), `${d} is unchanged until a person accepts`).toBe(before[d])
    }
    await expect.poll(() => stripStage(ana), { timeout: 30_000 }).toBe('features')

    // a person accepts: the problem in its document's Suggestions panel, the others through the API as Ana
    const second = await ana.context().newPage()
    await second.goto(`${j.home}/product/problem`)
    await openPanel(second, 'suggestions')
    const agentSuggestion = second.locator('[data-suggestion-source="agent"]')
    await expect(agentSuggestion).toHaveCount(1, { timeout: 30_000 })
    await agentSuggestion.locator('[data-suggestion-accept]').click()
    await untilStored(team, j.docs['product/problem']!, md => md.includes(PRODUCT_TEXT['product/problem']), 'the accepted problem')
    await second.close()
    for (const d of PRODUCT_DOCS.filter(d => d !== 'product/problem')) expect(await acceptAll(team, ANA, j.docs[d]!)).toBe(1)
    for (const d of PRODUCT_DOCS) expect(await storedMarkdown(team, j.docs[d]!)).toContain(PRODUCT_TEXT[d])

    // 4. one feature first: the feature document and the spec, the run saved at the design
    script.turn = [
      { calls: [['read_skill', { project: 'TOOL', skill: 'requirements-writing-rules' }]] },
      {
        calls: [
          ['propose_document', { type: 'feature', title: 'Tool catalogue', summary: 'The living document of the Tool catalogue feature', markdown: FEATURE_MARKDOWN }],
          ['propose_document', { type: 'spec', flow: 'requirements-first', title: 'Tool catalogue', summary: 'The spec of the Tool catalogue, with its requirements', markdown: REQUIREMENTS_MARKDOWN }],
          save({ step: 'design', product: 'new', scope: 'one', features: [FEATURE('design')], note: 'The team creates and approves the requirements, then the design.' }),
        ],
      },
      { text: 'I proposed the Tool catalogue feature document and its spec. Press Create on each, accept the requirements and approve them. "continue Get started" in any chat picks up at the design.', calls: [GO_ON] },
    ]
    await answerCard(ana, { q1: 'a' })
    await settled(ana)
    lap('feature proposals')
    const proposals = answer(ana).locator('[data-chat-proposal]')
    await expect(proposals).toHaveCount(2)
    expect((await client.call('specs.specs.list', { params: { orgId: team.orgId, projectId }, query: {} })).items, 'nothing is made before Create').toEqual([])
    await expect.poll(() => stripStage(ana), { timeout: 30_000 }).toBe('design')
    for (const summary of ['The living document of the Tool catalogue feature', 'The spec of the Tool catalogue, with its requirements']) {
      const p = proposals.filter({ hasText: summary })
      await p.locator('[data-proposal-apply]').click()
      await expect(p.locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    }
    const spec = await client.call('specs.specs.getBySlug', { params: { orgId: team.orgId, projectId, slug: 'tool-catalogue' } })
    const requirements = spec.documents.find((d: { kind: string }) => d.kind === 'requirements')!
    expect(await acceptAll(team, ANA, requirements.id)).toBe(2)
    const feature = (await client.call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId }, query: { kind: 'feature' } })).items.find((d: { name: string }) => d.name === 'tool-catalogue')!
    expect(await acceptAll(team, ANA, feature.id)).toBeGreaterThan(0)
    const reqMarkdown = await storedMarkdown(team, requirements.id)
    expect(lintEarsRequirements(parseRequirementsMd(reqMarkdown)), 'the accepted requirements pass the EARS check').toEqual([])
    expect((await phaseOf(team, spec.id, 'requirements')).state, 'the agent approved nothing').not.toBe('approved')
    await ownerApproves(team, spec.id, 'requirements')

    // the drawer closed after the requirements step (its card left open), the page reloaded: the button has gone
    await drawer(ana).locator('[data-agent-drawer-close]').click()
    await expect(drawer(ana)).toHaveCount(0)
    await ana.reload()
    await expect(HAS_NEW_SCREENS ? homeOf(ana) : ana.locator('[data-spec-row="tool-catalogue"]')).toBeVisible({ timeout: 60_000 })
    await expect(block(ana)).toHaveCount(0)
    await expect(drawer(ana), 'the drawer stays closed over the reload').toHaveCount(0)

    // 5. "continue Get started" in a new chat, no skill chosen: it reads the saved run and resumes at the design
    script.turn = [
      { calls: [['read_skill', { project: 'TOOL', skill: 'get-started' }], ['get_workflow_state', { project: 'TOOL', workflow: 'get_started' }]] },
      { calls: [['list_spec_documents', { project: 'TOOL' }], ['read_spec_document', { document: requirements.id }]] },
      { text: 'Get started is at the design: the Tool catalogue requirements are approved. Two questions about the app before I write its design:', calls: [DESIGN_CARD] },
    ]
    await ana.locator('[data-agent-drawer-toggle]').click()
    await expect(drawer(ana)).toBeVisible()
    await expect.poll(() => stripStage(ana), { timeout: 30_000 }).toBe('design')
    await chat(ana).locator('[data-chat-new]').click()
    await chat(ana).locator('[data-chat-question]').fill('continue Get started')
    await chat(ana).locator('[data-chat-send]').click()
    await settled(ana)
    lap('resumed')
    const chats = await chatsOf(team, ANA, projectId)
    expect(chats.map(c => c.id).sort()).toEqual([firstChat, expect.any(String)].sort())
    const resumed = chats.find(c => c.id !== firstChat)!
    expect((await messagesOf(team, ANA, resumed.id))[0]!.skills ?? [], 'no skill chosen: the agent found it').toEqual([])
    await expect(card(ana).getByRole('group', { name: '1. What kind of app is it?' })).toBeVisible()
    await expect(answer(ana)).toContainText('Get started is at the design')
    await expect(answer(ana).locator('[data-chat-proposal]')).toHaveCount(0)

    // 6. the design: the Technology document and the spec's design suggested, the run at the work items
    const designDoc = spec.documents.find((d: { kind: string }) => d.kind === 'design')!
    const designBefore = await storedMarkdown(team, designDoc.id)
    const techGuidance = Object.entries(guidanceOf(await storedMarkdown(team, j.docs['steering/tech']!))).find(([k]) => !k.startsWith('cell'))![1]
    script.turn = [
      { calls: [['read_skill', { project: 'TOOL', skill: 'design-writing-rules' }]] },
      {
        calls: [
          ['suggest_spec_change', { document: j.docs['steering/tech']!, kind: 'replace', quote: { exact: techGuidance }, text: 'TypeScript with a hosted PostgreSQL; a web app that works on a phone.', note: 'From your answers.' }],
          ['suggest_spec_change', { document: designDoc.id, kind: 'insert', quote: { exact: 'Overview' }, text: `\n${DESIGN_LINE}`, note: 'The Tool catalogue design.' }],
          save({ step: 'work_items', product: 'new', scope: 'one', features: [FEATURE('work_items')] }),
        ],
      },
      { text: 'I suggested the stack and the Tool catalogue design.', calls: [WORK_ITEMS_GO] },
    ]
    await answerCard(ana, { q1: 'a', q2: 'a' })
    await settled(ana)
    lap('design suggestions')
    await expect.poll(() => stripStage(ana), { timeout: 30_000 }).toBe('work_items')
    expect(await storedMarkdown(team, designDoc.id), 'the design is unchanged until a person accepts').toBe(designBefore)
    expect(await acceptAll(team, ANA, designDoc.id)).toBe(1)
    await untilStored(team, designDoc.id, md => md.includes(DESIGN_LINE), 'the accepted design')
    expect(await acceptAll(team, ANA, j.docs['steering/tech']!)).toBe(1)
    expect((await phaseOf(team, spec.id, 'design')).state, 'the agent approved nothing').not.toBe('approved')
    await ownerApproves(team, spec.id, 'design')

    // 7. the agent asks the phases and who takes them
    script.turn = [
      { calls: [['list_spec_documents', { project: 'TOOL' }]] },
      { text: 'The design is approved. How should the work be split, and who takes it?', calls: [PHASES_CARD] },
    ]
    await answerCard(ana, { q1: 'a' })
    await settled(ana)
    lap('phases card')
    await expect(card(ana).getByRole('textbox', { name: '2. Who takes the items of Build?' })).toBeVisible()

    // 8. answered: the work items, one proposal per phase, with the people chosen; one naming a Viewer is refused
    script.turn = [
      { calls: [['read_skill', { project: 'TOOL', skill: 'work-item-writing-rules' }]] },
      { calls: [['propose_work_items', { spec: 'tool-catalogue', phase: 'Build', summary: 'Build: the first try', items: [{ title: 'List a tool', assignee: VIEWER }] }]] },
      {
        calls: [
          ['propose_work_items', { spec: 'tool-catalogue', phase: 'Build', summary: 'Build: the Tool catalogue', items: [{ title: 'List a tool', purpose: 'Lenders list what they lend.', assignee: BEN.toUpperCase() }, { title: 'Show whether a tool is free', assignee: BEN }] }],
          ['propose_work_items', { spec: 'tool-catalogue', phase: 'Launch', summary: 'Launch: the Elm Street pilot', items: [{ title: 'Invite the 40 households', assignee: anaName }, { title: 'Write the help page' }] }],
          save({ step: 'done', product: 'new', scope: 'one', features: [FEATURE('done')] }),
        ],
      },
      { text: `I proposed the work items: Build for ${BEN}, Launch for ${anaName}. Press Create on each.` },
    ]
    await answerCard(ana, { q1: 'a' }, { q2: BEN, q3: anaName })
    await settled(ana)
    lap('work item proposals')
    const items = answer(ana).locator('[data-chat-proposal]')
    await expect(items).toHaveCount(2)
    const build = items.filter({ hasText: 'Build: the Tool catalogue' })
    const launch = items.filter({ hasText: 'Launch: the Elm Street pilot' })
    await expect(build.locator('[data-proposal-phase="new"]')).toHaveText(en('specs.agent.chat.proposal.newPhase', { name: 'Build' }))
    await expect(build.locator(`[data-proposal-assignee="${userIdOf(team, BEN)}"]`)).toHaveCount(2)
    await expect(launch.locator(`[data-proposal-assignee="${userIdOf(team, ANA)}"]`)).toHaveText(en('specs.agent.chat.proposal.assignee', { name: anaName }))
    await expect(launch.locator('[data-proposal-assignee]')).toHaveCount(1)
    await expectNoSeriousViolations(ana)
    // the run is done: the strip has gone
    await expect.poll(() => stripStage(ana), { timeout: 30_000 }).toBeNull()
    expect((await client.call('specs.workItems.list', { params: { orgId: team.orgId, projectId }, query: {} })).items, 'nothing is made before Create').toEqual([])

    // Create on each: the items in their new phases, assigned as the person chose
    for (const p of [build, launch]) {
      await p.locator('[data-proposal-apply]').click()
      await expect(p.locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    }
    const phases = ((await client.call('specs.phases.list', { params: { orgId: team.orgId, projectId } })) as { items: Array<{ id: string; name: string }> }).items
    expect(phases.map(p => p.name).sort()).toEqual(['Build', 'Launch'])
    const phaseName = (id: string | null) => phases.find(p => p.id === id)?.name ?? null
    const made = (await client.call('specs.workItems.list', { params: { orgId: team.orgId, projectId }, query: {} })).items as Array<{ title: string; phaseId: string | null; assigneeId: string | null }>
    expect(made.map(i => [i.title, phaseName(i.phaseId), i.assigneeId]).sort()).toEqual([
      ['Invite the 40 households', 'Launch', userIdOf(team, ANA)],
      ['List a tool', 'Build', userIdOf(team, BEN)],
      ['Show whether a tool is free', 'Build', userIdOf(team, BEN)],
      ['Write the help page', 'Launch', null],
    ])

    // the agent never approves or accepts: no such tool was offered, and the phases were approved by the owner only
    for (const n of script.offered) expect(n, 'no deciding tool is offered').not.toMatch(/approve|accept|reject_suggestion|withdraw/)
    console.log(`[grn-1.3] journey: ${times.join(', ')}; ${script.requests} model request(s); ${script.offered.size} tool(s) offered`)
  })
})

// ── a product partly built, partly new (RPL-4) ──────────────────────────────

interface Area {
  name: string
  answer: 'stays' | 'replaced' | 'new' | 'unknown'
  paths?: string[]
  document: string
}
const SHOP_AREAS: Area[] = [
  { name: 'Catalogue', answer: 'stays', paths: ['src/catalog'], document: 'catalogue' },
  { name: 'Cart and checkout', answer: 'replaced', paths: ['src/checkout'], document: 'cart-and-checkout' },
  { name: 'Accounts', answer: 'unknown', paths: ['src/accounts'], document: 'accounts' },
  { name: 'Loyalty points 🎁', answer: 'new', document: 'loyalty-points' },
]
const AREA_OPTIONS = ['It stays', 'It is being replaced', 'It is new', 'I do not know yet']
const saveAreas = (state: Record<string, unknown>): Call => ['set_workflow_state', { project: 'SHP', workflow: 'get_started', state: { product: 'mixed', ...state } }]
const whereWeStand = (areas: Area[]) => ['## Where we stand', '', '| Area | What happens with it | Last changed | Next step |', '| --- | --- | --- | --- |', ...areas.map(a => `| ${a.name} | ${{ stays: 'It stays', replaced: 'It is being replaced', new: 'It is new', unknown: 'Not known yet' }[a.answer]} | ${a.paths ? 'In this demo' : 'No code yet'} | ${{ stays: 'Reverse engineering', replaced: 'A parity list', new: 'Its first spec', unknown: 'Ask Ben' }[a.answer]} |`)].join('\n')

const areasBlock = (page: Page) => page.locator('[data-home-areas]')
const areaRow = (page: Page, answer: Area['answer'], name: string) => areasBlock(page).locator(`[data-area-row="${answer}:${name}"]`)
const question = (page: Page) => chat(page).locator('[data-chat-question]')

test.describe('Get started for a product partly built, partly new', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('the areas of the shop asked and answered, a folder for each, the next step of each on the home until done or dismissed, and the answers changed without a second folder', async ({ browser, browserName, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.skip(browserName !== 'chromium', 'the journey runs in Chromium')
    test.setTimeout(1_200_000)
    const { model, script } = await getStartedModel(scriptedModel)
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: BEN, orgRole: 'editor' }, { email: CAL, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const j = await setUp(team, fakeGithub, 'brownfield-shop')
    const projectId = j.project.projectId
    const client = clientOf(team)
    const product = j.docs['steering/product']!
    const shp = (tool: string, args: Record<string, unknown> = {}): Call => [tool, { project: 'SHP', ...args }]

    // 1. the third answer
    script.turn = [
      { calls: [shp('get_workflow_state', { workflow: 'get_started' }), shp('list_knowledge_folders')] },
      { calls: [['set_workflow_state', { project: 'SHP', workflow: 'get_started', state: { step: 'knowledge' } }]] },
      { text: 'I read the note Old checkout spec. The Product document is still empty.', calls: [NEW_OR_EXISTING] },
    ]
    const ana = team.people[ANA]!.page
    await ana.goto(j.home)
    await button(ana).click()
    await settled(ana)
    script.turn = [
      { calls: [saveAreas({ step: 'areas' }), shp('get_code_index_status')] },
      { calls: [shp('get_code_coverage', { lastChanged: ['src/catalog', 'src/checkout', 'src/accounts', 'src/not-there'] })] },
      { text: 'The code has three areas: Catalogue, Cart and checkout, and Accounts.', calls: [['ask_questions', { questions: [...SHOP_AREAS.slice(0, 3).map(a => ({ question: `What happens with ${a.name}?`, options: AREA_OPTIONS })), { question: 'Is there an area that is new and has no code yet? Write one on each line, or leave it empty.' }] }]] },
    ]
    await answerCard(ana, { q1: 'c' })
    await settled(ana)
    // the days came from the repository's own history
    for (const path of ['src/catalog', 'src/checkout', 'src/accounts']) expect(script.read).toMatch(new RegExp(`${path}[^\\n]{0,80}last changed on \\d{4}-\\d{2}-\\d{2}`))
    await expect.poll(() => stripStage(ana), { timeout: 30_000 }).toBe('areas')
    await expect(strip(ana)).toContainText(en('specs.agent.getStarted.stage.nextSteps'))
    await expect(strip(ana)).not.toContainText(en('specs.agent.getStarted.stage.workItems'))
    // nothing is on the home before an area is answered
    await expect(areasBlock(ana)).toHaveCount(0)

    // 2. each area answered: a folder for each and Where we stand
    script.turn = [
      { calls: [...SHOP_AREAS.map((a): Call => ['propose_document', { type: 'feature', title: a.name, summary: `The folder of ${a.name}`, markdown: `## Overview\n\n${a.name} of the shop.\n` }]), ['suggest_spec_change', { document: product, kind: 'insert', at: 'end', text: whereWeStand(SHOP_AREAS), note: 'From your answers.' }], saveAreas({ step: 'done', areas: SHOP_AREAS })] },
      { text: 'I proposed a folder for each area and suggested the table Where we stand.' },
    ]
    await answerCard(ana, { q1: 'a', q2: 'b', q3: 'd' }, { q4: 'Loyalty points 🎁' })
    await settled(ana)
    const proposals = answer(ana).locator('[data-chat-proposal]')
    await expect(proposals).toHaveCount(4)
    await expect.poll(() => stripStage(ana), { timeout: 30_000 }).toBeNull()
    for (const a of SHOP_AREAS) {
      const p = proposals.filter({ hasText: `The folder of ${a.name}` })
      await p.locator('[data-proposal-apply]').click()
      await expect(p.locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    }
    const folders = async () => ((await client.call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId }, query: { kind: 'feature' } })).items)
    expect((await folders()).map(d => d.name).sort()).toEqual(SHOP_AREAS.map(a => a.document).sort())
    // the table at the end of the Product document, accepted there by a person
    const doc = await ana.context().newPage()
    await doc.goto(`${j.home}/product/product`)
    await openPanel(doc, 'suggestions')
    const suggestion = doc.locator('[data-suggestion-source="agent"]')
    await expect(suggestion).toHaveCount(1, { timeout: 30_000 })
    await suggestion.locator('[data-suggestion-accept]').click()
    await untilStored(team, product, md => md.includes('## Where we stand') && /\| *Cart and checkout *\| *It is being replaced *\|/.test(md), 'the accepted table')
    await expect(doc.locator('table').last()).toContainText('Loyalty points 🎁')
    await doc.close()

    // 3. the home: the right next step for each area, in place of Start with the agent
    await drawer(ana).locator('[data-agent-drawer-close]').click()
    await expect(areasBlock(ana)).toBeVisible({ timeout: 60_000 })
    await expect(block(ana)).toHaveCount(0)
    await expect(areasBlock(ana).locator('[data-area-row]')).toHaveCount(3)
    for (const [answerOf, name, action] of [['stays', 'Catalogue', 'specs.project.areas.staysAction'], ['replaced', 'Cart and checkout', 'specs.project.areas.replacedAction'], ['new', 'Loyalty points 🎁', 'specs.project.areas.newAction']] as const) {
      await expect(areaRow(ana, answerOf, name).locator('[data-area-start]')).toHaveText(en(action))
      await expect(areaRow(ana, answerOf, name).locator('[data-area-folder]')).toHaveText(name)
    }
    await expect(areaRow(ana, 'replaced', 'Cart and checkout').locator('[data-area-paths]')).toContainText('src/checkout')
    await expect(areasBlock(ana).locator('[data-areas-undecided]')).toContainText('Accounts')
    await expectNoSeriousViolations(ana)
    await areasBlock(ana).screenshot({ path: test.info().outputPath('areas.png') })
    const wide = ana.viewportSize()!
    await ana.setViewportSize({ width: 320, height: 800 })
    expect(await ana.evaluate(() => document.documentElement.scrollWidth), 'the block fits 320 px').toBeLessThanOrEqual(320)
    await areasBlock(ana).screenshot({ path: test.info().outputPath('areas-320.png') })
    await ana.setViewportSize(wide)

    // 4. a button fills the drawer and sends nothing: Reverse engineering for an area that stays, no skill for the others
    const chatsBefore = (await chatsOf(team, ANA, projectId)).length
    await areaRow(ana, 'stays', 'Catalogue').locator('[data-area-start]').click()
    await expect(question(ana)).toHaveValue(/^Write the documents of the area “Catalogue” from its code[^\n]*\nIts code is in: src\/catalog\nIts folder in the feature tree is the feature document “catalogue”\.$/)
    await expect(chat(ana).locator('[data-chat-skill="reverse-engineering"]')).toBeVisible()
    await ana.keyboard.press('Escape')
    await expect(areaRow(ana, 'stays', 'Catalogue').locator('[data-area-start]')).toBeFocused()
    await areaRow(ana, 'replaced', 'Cart and checkout').locator('[data-area-start]').click()
    await expect(question(ana)).toHaveValue(/^“Cart and checkout” is being replaced\./)
    await expect(chat(ana).locator('[data-chat-skill]')).toHaveCount(0)
    await ana.keyboard.press('Escape')
    await areaRow(ana, 'new', 'Loyalty points 🎁').locator('[data-area-start]').focus()
    await ana.keyboard.press('Enter')
    await expect(question(ana)).toHaveValue(/^Write the first spec of the new area “Loyalty points 🎁” with me\./)
    await expect(question(ana)).not.toHaveValue(/is being replaced/)
    await question(ana).fill('')
    await ana.keyboard.press('Escape')
    expect((await chatsOf(team, ANA, projectId)).length, 'nothing was sent').toBe(chatsBefore)

    // 5. who sees what: a Commenter the steps without Dismiss, a Viewer nothing
    const cal = team.people[CAL]!.page
    await cal.goto(j.home)
    await expect(areasBlock(cal).locator('[data-area-start]')).toHaveCount(3, { timeout: 60_000 })
    await expect(areasBlock(cal).locator('[data-area-dismiss]')).toHaveCount(0)
    const viewer = team.people[VIEWER]!.page
    await viewer.goto(j.home)
    await expect(homeOf(viewer)).toBeVisible({ timeout: 60_000 })
    await expect(areasBlock(viewer)).toHaveCount(0)

    // 6. dismissed for the project: a double click dismisses once, Undo takes it back, by keyboard too
    const cart = areaRow(ana, 'replaced', 'Cart and checkout')
    await cart.locator('[data-area-dismiss]').dblclick()
    await expect(cart).toHaveAttribute('data-area-dismissed', '')
    await expect(cart.locator('[data-area-undo]')).toBeFocused()
    await expect(areaRow(cal, 'replaced', 'Cart and checkout'), 'gone in another person’s open page').toHaveCount(0, { timeout: 30_000 })
    await ana.keyboard.press('Enter')
    await expect(cart.locator('[data-area-start]')).toBeFocused()
    await expect(areaRow(cal, 'replaced', 'Cart and checkout')).toHaveCount(1, { timeout: 30_000 })
    // a request that fails says so (a passing fault is a toast), and the step stays
    team.people[ANA]!.consoleGuard.allow(/\/area-steps$/)
    await ana.route('**/area-steps', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Try again', requestId: 'r' } }) }))
    await cart.locator('[data-area-dismiss]').click()
    await expect(ana.locator('.web-request-error')).toContainText(en('specs.project.errors.unavailable'))
    await expect(cart).toHaveAttribute('data-area-answer', 'replaced')
    await ana.unroute('**/area-steps')
    await cart.locator('[data-area-dismiss]').click()
    await expect(cart).toHaveAttribute('data-area-dismissed', '')
    await expect(ana.locator('.web-request-error')).toHaveCount(0)
    await ana.reload()
    await expect(areasBlock(ana).locator('[data-area-row]')).toHaveCount(2, { timeout: 60_000 })
    await expect(ana.locator('[data-activity-verb="specs.area_step.dismissed"]').first()).toContainText('dismissed the next step of an area')

    // 7. done: a feature under the Catalogue's folder takes its step away, without a reload
    const catalogue = (await folders()).find(d => d.name === 'catalogue')!
    const search = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'feature', name: 'product-search', title: 'Product search' } })
    await client.call('specs.features.move', { params: { orgId: team.orgId, documentId: search.id }, body: { parentId: catalogue.id } })
    await expect(areaRow(ana, 'stays', 'Catalogue')).toHaveCount(0, { timeout: 60_000 })

    // 8. the answers changed in a new chat: the saved ones are chosen, no folder is made twice
    const changed = SHOP_AREAS.map(a => (a.name === 'Accounts' ? { ...a, answer: 'replaced' as const } : a))
    script.turn = [
      { calls: [shp('get_workflow_state', { workflow: 'get_started' })] },
      { text: 'The areas as saved:', calls: [['ask_questions', { questions: SHOP_AREAS.map(a => ({ question: `What happens with ${a.name}?`, options: AREA_OPTIONS, recommended: ['stays', 'replaced', 'new', 'unknown'].indexOf(a.answer), preselect: true })) }]] },
    ]
    await areasBlock(ana).locator('[data-areas-change]').click()
    await expect(question(ana)).toHaveValue(en('specs.project.areas.changePrompt'))
    await expect(chat(ana).locator('[data-chat-skill="get-started"]')).toBeVisible()
    await chat(ana).locator('[data-chat-send]').click()
    await settled(ana)
    for (const a of SHOP_AREAS) expect(script.read, `${a.name}'s folder is known`).toContain(`folder \\"${a.document}\\" (created)`)
    await expect(card(ana).locator('[data-question-option="q1:a"] input')).toBeChecked()
    await expect(card(ana).locator('[data-question-option="q3:d"] input')).toBeChecked()
    script.turn = [{ calls: [saveAreas({ step: 'done', areas: changed })] }, { text: 'Accounts is being replaced now: its next step is a parity list.' }]
    await answerCard(ana, { q3: 'b' })
    await settled(ana)
    await expect(answer(ana).locator('[data-chat-proposal]')).toHaveCount(0)
    await drawer(ana).locator('[data-agent-drawer-close]').click()
    await expect(areaRow(ana, 'replaced', 'Accounts')).toBeVisible({ timeout: 60_000 })
    await expect(areasBlock(ana).locator('[data-areas-undecided]')).toHaveCount(0)
    // what was dismissed stays dismissed, and the folders are the four and the feature made above
    await expect(areaRow(ana, 'replaced', 'Cart and checkout')).toHaveCount(0)
    expect((await folders()).map(d => d.name).sort()).toEqual([...SHOP_AREAS.map(a => a.document), 'product-search'].sort())

    // 9. its old features listed: the button leads to the parity plans (RPL-1), and a plan of the area ends the step
    const accounts = (await folders()).find(d => d.name === 'accounts')!
    const signIn = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'feature', name: 'sign-in', title: 'Sign in' } })
    await client.call('specs.features.move', { params: { orgId: team.orgId, documentId: signIn.id }, body: { parentId: accounts.id } })
    const compare = areaRow(ana, 'replaced', 'Accounts').locator('[data-area-start]')
    await expect(compare).toHaveText(en('specs.project.areas.listedAction'), { timeout: 60_000 })
    await expectNoSeriousViolations(ana)
    await compare.focus()
    await ana.keyboard.press('Enter')
    await expect(ana).toHaveURL(/\/specs\/SHP\/parity$/)
    await expect(ana.locator('[data-parity-none]')).toBeVisible()
    await ana.goBack()
    await expect(compare).toBeVisible({ timeout: 60_000 })
    await client.call('specs.parity.create', { params: { orgId: team.orgId, projectId }, body: { name: 'Accounts', old: { projectId, folderId: accounts.id }, new: { folderId: (await folders()).find(d => d.name === 'loyalty-points')!.id } } })
    await expect(areaRow(ana, 'replaced', 'Accounts')).toHaveCount(0, { timeout: 60_000 })
    await expect(areasBlock(ana).locator('[data-area-row]')).toHaveCount(1)

    // 10. guided workflows off: the block goes
    team.people[ANA]!.consoleGuard.allow(/\/spec-projects\/[^/]+\/workflows\/get_started$/)
    await setFlag('specs.agent_workflows', '--deny-org', team.orgSlug)
    try {
      await expect(async () => {
        await ana.reload()
        await expect(homeOf(ana)).toBeVisible()
        await expect(areasBlock(ana)).toHaveCount(0, { timeout: 2_000 })
      }).toPass({ timeout: 90_000 })
    } finally {
      await setFlag('specs.agent_workflows', '--remove-deny-org', team.orgSlug)
    }
  })
})

test.describe('Get started without a turn', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('words in the box, or no copy of the skill: "Get started" waits in the box and nothing is sent; a spec made in another tab and each kill switch take the button away', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(300_000)
    const { model, script } = await getStartedModel(scriptedModel)
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const j = await setUp(team, fakeGithub)
    const projectId = j.project.projectId
    const ana = team.people[ANA]!.page
    await ana.goto(j.home)
    await expect(button(ana)).toBeVisible({ timeout: 60_000 })

    // words typed in the drawer's box first: the button puts "Get started" before them and sends nothing
    await ana.locator('[data-agent-drawer-toggle]').click()
    await chat(ana).locator('[data-chat-question]').fill('Only the catalogue, please 🙂')
    await ana.keyboard.press('Escape')
    await button(ana).click()
    await expect(chat(ana).locator('[data-chat-question]')).toHaveValue(`${en('specs.agent.getStarted.words')}\n\nOnly the catalogue, please 🙂`)
    await expect(chat(ana).locator('[data-chat-skill="get-started"]')).toBeVisible()
    expect(await chatsOf(team, ANA, projectId), 'nothing was sent').toEqual([])
    await chat(ana).locator('[data-chat-question]').fill('')
    await ana.keyboard.press('Escape')

    // no copy of the skill (the team deleted it): the words wait in the box, nothing is sent
    const skills = (await clientOf(team).call('specs.skills.list', { params: { orgId: team.orgId, projectId } })).items as Array<{ id: string; source: string | null }>
    const copy = skills.find(s => s.source === 'builtin/get-started')!
    await clientOf(team).call('specs.skills.delete', { params: { orgId: team.orgId, projectId, documentId: copy.id } })
    await ana.reload()
    await button(ana).click()
    await expect(chat(ana).locator('[data-chat-question]')).toHaveValue(en('specs.agent.getStarted.words'), { timeout: 30_000 })
    await holds(async () => (await chatsOf(team, ANA, projectId)).length, 0, 1_500, 'the chats (nothing is sent)')
    expect(script.requests).toBe(0)
    await ana.keyboard.press('Escape')

    // a spec made in another tab: the button goes (the home reads the project again on its events)
    const made = await createSpec(team, projectId, { name: 'Made elsewhere', type: 'feature' })
    await expect(block(ana)).toHaveCount(0, { timeout: 60_000 })
    await clientOf(team).call('specs.specs.delete', { params: { orgId: team.orgId, specId: made.id } })
    await ana.reload()
    await expect(button(ana)).toBeVisible({ timeout: 60_000 })

    // the kill switches: skills off takes the button away; guided workflows off takes it and the route away
    await setFlag('specs.agent_chat_skills', '--deny-org', team.orgSlug)
    try {
      await expect(async () => {
        await ana.reload()
        await expect(homeOf(ana)).toBeVisible()
        await expect(block(ana)).toHaveCount(0, { timeout: 2_000 })
      }).toPass({ timeout: 90_000 })
    } finally {
      await setFlag('specs.agent_chat_skills', '--remove-deny-org', team.orgSlug)
    }
    // the route answers 404 with the switch off: the browser logs each read it refused (matched by its address)
    team.people[ANA]!.consoleGuard.allow(/\/spec-projects\/[^/]+\/workflows\/get_started$/)
    await setFlag('specs.agent_workflows', '--deny-org', team.orgSlug)
    try {
      await expect(async () => {
        expect(await clientOf(team).call('specs.workflows.get', { params: { orgId: team.orgId, projectId, workflow: 'get_started' } }).then(() => 200, (e: { status?: number }) => e.status)).toBe(404)
      }).toPass({ timeout: 90_000 })
      await ana.reload()
      await expect(homeOf(ana)).toBeVisible()
      await expect(block(ana)).toHaveCount(0)
      await ana.locator('[data-agent-drawer-toggle]').click()
      await expect(drawer(ana)).toBeVisible()
      await expect(strip(ana)).toHaveCount(0)
      // the rest of the project home still works: the Specs list and Ask the agent are there
      await expect(chat(ana).locator('[data-chat-question]')).toBeVisible()
    } finally {
      await setFlag('specs.agent_workflows', '--remove-deny-org', team.orgSlug)
    }
  })
})
