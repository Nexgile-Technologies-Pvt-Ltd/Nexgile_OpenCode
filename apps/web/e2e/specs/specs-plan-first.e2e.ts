/**
 * GRN-7 (#690): **Plan first** in the browser, on the local stack.
 *
 * - **The switch** (every browser the run has; no runner needed): the question box's **Plan first** checkbox, by
 *   keyboard, with its hint as its description; a question sent with it says "Plan first" and is stored `planOnly`; it is
 *   remembered per chat (a new chat starts unchecked) and over a reload; the box fits 320 px; axe finds nothing serious;
 *   the kill switch `specs.agent_plan_first` takes the checkbox away and the API refuses `planOnly` (403).
 * - **A plan with a scripted model** (Chromium, runner containers: `NEXGILE_DEV_RUNNERS=provider`): the Plan first turn
 *   is offered no write tool, and a write it calls anyway by name is refused and changes nothing (the runner's session
 *   answers "not found": it lists no such tool; the platform's own `insufficient_scope` for a call with the turn's token
 *   is tested in turns.integration.ts); its prompt has the Plan first section with the project's Plan skill; the answer
 *   ends with the options card. Picking an option runs a turn that is offered the write tools and whose comment is made.
 *   A second Plan first question in the same chat (the switch stayed checked) is offered no write again, in the session
 *   that wrote before, and its write is refused.
 *
 * Firefox and WebKit run the first test only where the run has them (a Claude Code web session has Chromium alone).
 */
import type { Page } from '@playwright/test'
import type { AgentChatMessage } from '@nexgile/platform-client'
import { lastMessageRole, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel, StartScriptedModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { editorSpec } from './support/spec-editor.ts'
import { clientOf, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const PICK = 'Which option should I carry out?'

const chat = (page: Page) => page.locator('[data-agent-chat]')
const box = (page: Page) => chat(page).locator('[data-chat-question]')
const planSwitch = (page: Page) => chat(page).locator('[data-chat-plan-first-switch]')
const answer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const card = (page: Page) => chat(page).locator('[data-chat-questions]').last()

/** The organisation's shared AI connection to the model, its default (as the agent chat tests). */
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

/** Runner containers coming and going make Chromium fail requests in flight (as the agent chat tests say). */
function allowNetworkChanges(team: SpecsTeam, ownerGuard: ConsoleGuard): void {
  ownerGuard.allow('net::ERR_NETWORK_CHANGED')
  for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
}

async function chatsOf(team: SpecsTeam, email: string, projectId: string) {
  return (await clientOf(team, team.people[email]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId }, query: {} })).items
}

async function messagesOf(team: SpecsTeam, email: string, chatId: string): Promise<AgentChatMessage[]> {
  return (await clientOf(team, team.people[email]!).call('specs.agentChats.get', { params: { orgId: team.orgId, chatId } })).messages
}

/** Types the question and sends it with Ctrl+Enter (⌘Enter), the box's own submit. */
async function ask(page: Page, text: string): Promise<void> {
  await box(page).fill(text)
  await box(page).press('ControlOrMeta+Enter')
  await expect(box(page)).toHaveValue('', { timeout: 30_000 })
}

test('GRN-7: the Plan first switch: by keyboard with its hint; a question sent with it says so; remembered per chat and over a reload; 320 px; the kill switch takes it away', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const model = await scriptedModel(() => ({ content: 'Two options.' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  allowNetworkChanges(team, consoleGuard)
  await shareConnection(team, model)
  const target = await editorSpec(team, { [ANA]: 'editor', [VIEWER]: 'viewer' }, 'PF')
  const askPage = `${specsPaths.project(team.orgSlug, target.project.key)}/ask`
  const ana = team.people[ANA]!.page
  await ana.goto(askPage)
  await expect(box(ana)).toBeVisible({ timeout: 60_000 })

  // a labelled checkbox, unchecked in a new chat; by keyboard, Space checks it and the hint describes it
  await expect(planSwitch(ana)).toHaveAccessibleName(en('specs.agent.chat.planFirst.label'))
  await expect(planSwitch(ana)).not.toBeChecked()
  await expect(chat(ana).locator('[data-chat-plan-first-hint]')).toHaveCount(0)
  await planSwitch(ana).focus()
  await ana.keyboard.press('Space')
  await expect(planSwitch(ana)).toBeChecked()
  await expect(planSwitch(ana)).toHaveAccessibleDescription(en('specs.agent.chat.planFirst.hint'))
  await expectNoSeriousViolations(ana)

  // 320 px: the box with the switch fits the width
  const wide = ana.viewportSize()!
  await ana.setViewportSize({ width: 320, height: 800 })
  const at = await planSwitch(ana).boundingBox()
  expect(at!.x + at!.width, 'the switch fits 320 px').toBeLessThanOrEqual(320)
  expect(await ana.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(1)
  await ana.setViewportSize(wide)

  // sent with it: the new chat's question is Plan first, and says so
  await ask(ana, 'Plan the recovery codes for sign-in.')
  const question = chat(ana).locator('[data-chat-message="person"]').first()
  await expect(question.locator('[data-chat-plan-first]')).toHaveText(en('specs.agent.chat.planFirst.sent'), { timeout: 30_000 })
  const [planned] = await chatsOf(team, ANA, target.project.id)
  expect((await messagesOf(team, ANA, planned!.id))[0]).toMatchObject({ role: 'person', planOnly: true })
  await expect(planSwitch(ana)).toBeChecked()

  // a new chat starts unchecked; a question there goes without it
  await chat(ana).locator('[data-chat-new]').click()
  await expect(planSwitch(ana)).not.toBeChecked()
  await ask(ana, 'What does sign-in need?')
  await expect(chat(ana).locator('[data-chat-message="person"]').first()).toContainText('What does sign-in need?', { timeout: 30_000 })
  await expect(chat(ana).locator('[data-chat-plan-first]')).toHaveCount(0)
  const plain = (await chatsOf(team, ANA, target.project.id)).find((c) => c.id !== planned!.id)!
  expect((await messagesOf(team, ANA, plain.id))[0]!.planOnly).toBeUndefined()

  // back to the first chat: still checked; and over a reload, each chat as its last question was sent
  await chat(ana).locator(`[data-chat-item="${planned!.id}"]`).click()
  await expect(planSwitch(ana)).toBeChecked({ timeout: 30_000 })
  await ana.reload()
  await expect(box(ana)).toBeVisible({ timeout: 60_000 })
  await chat(ana).locator(`[data-chat-item="${planned!.id}"]`).click()
  await expect(chat(ana).locator('[data-chat-plan-first]')).toHaveCount(1, { timeout: 30_000 })
  await expect(planSwitch(ana)).toBeChecked()
  await chat(ana).locator(`[data-chat-item="${plain.id}"]`).click()
  await expect(chat(ana).locator('[data-chat-message="person"]').first()).toContainText('What does sign-in need?', { timeout: 30_000 })
  await expect(planSwitch(ana)).not.toBeChecked()

  // a Viewer may plan too (asking is reading)
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(askPage)
  await expect(planSwitch(viewer)).toBeVisible({ timeout: 60_000 })

  // the kill switch: the checkbox goes, and the API refuses planOnly
  await setFlag('specs.agent_plan_first', '--deny-org', team.orgSlug)
  try {
    await expect(async () => {
      await ana.reload()
      await expect(box(ana)).toBeVisible()
      await expect(planSwitch(ana)).toHaveCount(0, { timeout: 2_000 })
    }).toPass({ timeout: 90_000 })
    const client = clientOf(team, team.people[ANA]!)
    const refused = await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: plain.id }, body: { text: 'Plan it.', planOnly: true, delivery: 'queue' } }, { idempotencyKey: crypto.randomUUID() }).then(
      () => ({ status: 200, code: '' }),
      (e: { status?: number; code?: string }) => ({ status: e.status, code: e.code }),
    )
    expect(refused).toEqual({ status: 403, code: 'feature_disabled' })
  } finally {
    await setFlag('specs.agent_plan_first', '--remove-deny-org', team.orgSlug)
  }
})

// ── a plan with a scripted model ────────────────────────────────────────────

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

const offeredOf = (body: unknown) => ((body as { tools?: Array<{ function?: { name?: string }; name?: string }> })?.tools ?? []).map(t => String(t.function?.name ?? t.name ?? ''))

/**
 * The model the test drives: `script.turn` is the turn the test expects next. A tool the session does not offer is
 * called by the name the Specs source would give it (`mcp__<slug>__<tool>`), as a model that saw it earlier would.
 */
async function planModel(scriptedModel: StartScriptedModel, mark: string) {
  const script: { turn: Step[]; bodies: unknown[] } = { turn: [], bodies: [] }
  const model = await scriptedModel(body => {
    if (!JSON.stringify((body as { messages?: unknown })?.messages ?? []).includes(mark)) return undefined
    script.bodies.push(body)
    const step = script.turn[stepInTurn(body)]
    if (!step) return { content: lastMessageRole(body) === 'tool' ? 'Done.' : 'Nothing to do.' }
    const prefix = offeredOf(body).find(n => /^mcp__specs-chat-[a-z0-9]+__/.test(n))?.replace(/__[^_]+(?:_[^_]+)*$/, '__') ?? ''
    const toolCalls = (step.calls ?? []).map(([tool, args]) => ({ name: offeredToolName(body, new RegExp(`__${tool}$`)) ?? `${prefix}${tool}`, arguments: args }))
    return { ...(step.text ? { content: step.text } : {}), ...(toolCalls.length > 0 ? { toolCalls } : {}) }
  }, { reply: 'ok' })
  return { model, script }
}

test.describe('Plan first with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('GRN-7: a Plan first turn is offered no write, a write it calls is refused and changes nothing, and it ends with the options card; picking an option writes; the next plan in the same session is refused again', async ({ browser, browserName, specsTeam, scriptedModel, consoleGuard }) => {
    test.skip(browserName !== 'chromium', 'the scripted run is Chromium only; the switch test runs in every browser')
    test.setTimeout(900_000)
    const mark = `recovery-${crypto.randomUUID().slice(0, 8)}`
    const { model, script } = await planModel(scriptedModel, mark)
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const target = await editorSpec(team, { [ANA]: 'editor' }, 'PR')
    const requirements = target.documents.requirements!
    const threads = async () => (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: requirements }, query: { status: 'all' } })).items as Array<{ id: string }>
    const before = (await threads()).length
    const comment = (body: string): Call => ['comment_on_document', { document: requirements, body }]
    const OPTIONS = 'Option A: one recovery code by email. Option B: ten printed codes. I recommend A: it needs no new screen.'

    const ana = team.people[ANA]!.page
    await ana.goto(`${specsPaths.project(team.orgSlug, target.project.key)}/ask`)
    await expect(box(ana)).toBeVisible({ timeout: 60_000 })
    await planSwitch(ana).check()

    // the plan: reads, tries to write anyway, then offers the options in a card
    script.turn = [
      { calls: [['read_spec_document', { document: requirements }]] },
      { calls: [comment('Option A, written before the pick.')] },
      { text: OPTIONS, calls: [['ask_questions', { questions: [{ question: PICK, options: ['A: one code by email', 'B: ten printed codes'], recommended: 0, other: true }] }]] },
    ]
    const firstAt = script.bodies.length
    await ask(ana, `Plan ${mark} for sign-in.`)
    await expect(card(ana)).toHaveAttribute('data-questions-state', 'open', { timeout: 300_000 })
    await expect(answer(ana)).toContainText('I recommend A')
    const plan = script.bodies.slice(firstAt)
    const planOffered = offeredOf(plan[0]).map(n => n.replace(/^.*__/, ''))
    expect(planOffered, 'the card is offered').toContain('ask_questions')
    for (const write of ['comment_on_document', 'suggest_spec_change', 'propose_work_items', 'propose_document']) expect(planOffered, `${write} is not offered`).not.toContain(write)
    const prompt = JSON.stringify(plan[0])
    expect(prompt).toContain('## Plan first')
    expect(prompt).toContain('<skill name=\\"plan\\"')
    // the runner's session lists no write tool for this turn, so a call by name is refused there ("not found"); a client
    // that calls the platform with the turn's token gets insufficient_scope (turns.integration.ts)
    const refusedWith = toolResultTexts(plan[2]).at(-1) ?? ''
    expect(refusedWith, 'the write was refused').toMatch(/insufficient_scope|not found/)
    console.log(`[grn-7] a write called in the plan answered: ${refusedWith.slice(0, 300)}`)
    expect((await threads()).length, 'the plan changed nothing').toBe(before)
    const [made] = await chatsOf(team, ANA, target.project.id)
    const [question, planAnswer] = await messagesOf(team, ANA, made!.id)
    expect([question!.planOnly, planAnswer!.planOnly]).toEqual([true, true])
    expect(planAnswer!.skills?.map(s => s.name)).toEqual(['plan'])
    await expectNoSeriousViolations(ana)

    // the pick: offered the writes, and its comment is made
    script.turn = [{ calls: [comment('Option A: one recovery code by email.')] }, { text: 'I carried out option A: a comment on the requirements.' }]
    const pickAt = script.bodies.length
    await card(ana).locator('[data-question-option="q1:a"] input').check()
    await card(ana).locator('[data-questions-submit]').click()
    await expect(card(ana)).toHaveAttribute('data-questions-state', 'answered', { timeout: 30_000 })
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done', { timeout: 300_000 })
    await expect(answer(ana)).toContainText('I carried out option A')
    const pick = script.bodies.slice(pickAt)
    expect(offeredOf(pick[0]).map(n => n.replace(/^.*__/, ''))).toContain('comment_on_document')
    expect(JSON.stringify(pick[0])).toContain('## Carry out the plan')
    expect((await threads()).length, 'the pick made its comment').toBe(before + 1)
    // the switch stayed checked in this chat
    await expect(planSwitch(ana)).toBeChecked()

    // a second plan in the same chat (the session that wrote): its write is refused again
    script.turn = [
      { calls: [comment('Option B, written before the pick.')] },
      { text: 'Option A: SMS. Option B: none.', calls: [['ask_questions', { questions: [{ question: PICK, options: ['A: SMS', 'B: none'], recommended: 0, other: true }] }]] },
    ]
    const againAt = script.bodies.length
    await ask(ana, `Now plan ${mark} by SMS.`)
    await expect(card(ana)).toHaveAttribute('data-questions-state', 'open', { timeout: 300_000 })
    const again = script.bodies.slice(againAt)
    const refusedAgain = toolResultTexts(again[1]).at(-1) ?? ''
    console.log(`[grn-7] second plan: offered ${offeredOf(again[0]).filter(n => n.startsWith('mcp__')).map(n => n.replace(/^.*__/, '')).sort().join(', ')}; the write answered: ${refusedAgain.slice(0, 300)}`)
    expect(offeredOf(again[0]).map(n => n.replace(/^.*__/, '')), 'the session that wrote lists no write for the plan').not.toContain('comment_on_document')
    expect(refusedAgain, 'the write was refused').toMatch(/insufficient_scope|not found/)
    expect((await threads()).length, 'the second plan changed nothing').toBe(before + 1)
    const last = (await messagesOf(team, ANA, made!.id)).filter(m => m.role === 'person').at(-1)
    expect(last!.planOnly).toBe(true)
  })
})
