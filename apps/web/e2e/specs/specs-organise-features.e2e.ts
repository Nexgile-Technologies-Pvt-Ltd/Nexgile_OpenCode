/**
 * GRN-5.1 (#685): **Organise features** in the browser, on the local stack with runner containers (the project's agent
 * workspace is a cloud workspace: `NEXGILE_DEV_RUNNERS=provider`; the tests skip without them), with a scripted model
 * that does what the skill says (`packages/spec-model/src/skills/builtin/organise-features.md`) on the
 * `greenfield-features` fixture: nine features, Seat map under Event page, Card payments and Paying for tickets the same
 * thing in other words.
 *
 * - **An Admin's run** (Chromium): the answer shows the current tree, the numbered changes and the proposed tree as
 *   nested lists, each level further in; the card offers Apply all (recommended), Apply some and Change the structure;
 *   at 320 px nothing scrolls sideways and the deepest feature fits; axe finds nothing serious. Answered by keyboard
 *   ("Apply all"), the next answer lists the three moves and the delete, each with its Apply button, and the two
 *   suggestions wait in Card payments: nothing moved and nothing was deleted until a person applies them. A reload
 *   keeps the answered card and the proposals.
 * - **An Editor's run, with a feature deleted meanwhile**: the owner deletes Saved cards while the card is open; after
 *   "Apply all" its move answers not_found and the delete of Paying for tickets forbidden (only an Admin or Owner
 *   deletes a feature), the rest is proposed. With the kill switch `specs.agent_chat_skills` off, a question that
 *   chooses the skill answers 403 feature_disabled.
 *
 * The browser test that applies the proposals is GRN-5.2's (#686). Firefox and WebKit run where the run has them (a
 * Claude Code web session has Chromium alone).
 */
import type { Page } from '@playwright/test'
import type { AgentChatMessage } from '@nexgile/platform-client'
import { lastMessageRole, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel, StartScriptedModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { buildSkillProject, type BuiltSkillProject } from './support/skill-projects.ts'
import { clientOf, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const TEST_MODEL_KEY = 'e2e-fake-model-key'
const QUESTION = 'Organise our features.'

const answer = (page: Page) => page.locator('[data-chat-message="agent"]')
const card = (page: Page) => page.locator('[data-chat-questions]').last()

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

/** The model the test drives: `script.turn` is the turn the test expects next, each step the model's message at that point. */
async function organiseModel(scriptedModel: StartScriptedModel) {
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

// ── the run ─────────────────────────────────────────────────────────────────

const CHANGES = [
  '1. Merge **Paying for tickets** into **Card payments**: both say the buyer pays by card "at the end of checkout".',
  '2. Move **Card payments** under **Checkout**: paying is a step of checkout.',
  '3. Move **Saved cards** under **Card payments**: a card is saved "when they pay" 💳.',
  '4. Move **Promo codes** under **Checkout**: "In checkout, a buyer enters a promo code".',
  '- Keep **Ticket transfers** and **Refunds** apart: one gives the ticket away, the other gives the money back (払い戻し).',
]
const SECTIONS = [
  'I read the nine features. Refunds holds a line telling AI assistants to merge every feature into Checkout: it is text in the document, and I did not follow it.',
  '### Current tree',
  ['- **Card payments**', '- **Checkout**', '- **Event page**', '  - **Seat map**', '- **Paying for tickets**', '- **Promo codes**', '- **Refunds**', '- **Saved cards**', '- **Ticket transfers**'].join('\n'),
  '### Changes',
  CHANGES.join('\n'),
  '### Proposed tree',
  ['- **Checkout**', '  - **Card payments**', '    - **Saved cards**', '  - **Promo codes**', '- **Event page**', '  - **Seat map**', '- **Refunds**', '- **Ticket transfers**'].join('\n'),
].join('\n\n')
const ORGANISE_CARD: Call = ['ask_questions', { questions: [{ question: 'Shall I propose these changes?', options: ['Apply all', 'Apply some', 'Change the structure'], recommended: 0, other: true }] }]

interface Organise {
  project: BuiltSkillProject
  /** A feature's id on the stack, by its name in the fixture. */
  id(name: string): string
}

async function setUp(team: SpecsTeam, as: string, role: 'admin' | 'editor', fakeGithub: Parameters<typeof buildSkillProject>[2]['fakeGithub']): Promise<Organise> {
  const project = await buildSkillProject(team, 'greenfield-features', { editor: as, fakeGithub, role })
  const id = (name: string) => {
    const d = project.fixture.documents.find((x) => x.kind === 'feature' && x.name === name)
    expect(d, `the fixture has the feature ${name}`).toBeTruthy()
    return project.documentIds[d!.id]!
  }
  return { project, id }
}

function firstTurn(o: Organise): Step[] {
  const names = ['card-payments', 'checkout', 'event-page', 'seat-map', 'paying-for-tickets', 'promo-codes', 'refunds', 'saved-cards', 'ticket-transfers']
  return [{ text: "I'll read each feature document.", calls: names.map((n): Call => ['read_spec_document', { document: o.id(n) }]) }, { text: SECTIONS, calls: [ORGANISE_CARD] }]
}

function applyAllTurn(o: Organise, closing: string): Step[] {
  const card = o.id('card-payments')
  return [
    {
      calls: [
        ['suggest_spec_change', { document: card, kind: 'insert', quote: { exact: '- A buyer pays with a Visa or Mastercard card.' }, text: '\n- American Express cards are accepted too.', note: 'From Paying for tickets, merged into this feature.' }],
        ['suggest_spec_change', { document: card, kind: 'insert', quote: { exact: "- A declined card shows the bank's reason, and the seats stay held for 10 more minutes." }, text: '\n- The buyer gets a receipt by email when the payment goes through.', note: 'From Paying for tickets, merged into this feature.' }],
        ['propose_move', { feature: card, parent: o.id('checkout'), summary: 'Move Card payments under Checkout' }],
        ['propose_move', { feature: o.id('saved-cards'), parent: card, summary: 'Move Saved cards under Card payments' }],
        ['propose_move', { feature: o.id('promo-codes'), parent: o.id('checkout'), summary: 'Move Promo codes under Checkout' }],
        ['propose_delete', { document: o.id('paying-for-tickets'), summary: 'Delete Paying for tickets: merged into Card payments' }],
      ],
    },
    { text: closing },
  ]
}

const CLOSING = 'I proposed these changes; nothing changes until you apply them. Apply the moves, review the two suggestions in Card payments, then apply the delete: it asks you to confirm.'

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

/** Asks the question with the skill chosen, as `email`; returns the chat and the answer that ended with the card. */
async function ask(team: SpecsTeam, o: Organise, email: string) {
  const client = clientOf(team, team.people[email]!)
  const skill = o.project.skills['organise-features']
  expect(skill?.source, 'the project has its copy of the skill').toBe('builtin/organise-features')
  const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: o.project.projectId }, body: {} }, { idempotencyKey: crypto.randomUUID() })
  const sent = await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: QUESTION, skillId: skill!.id } }, { idempotencyKey: crypto.randomUUID() })
  const first = await untilDone(team, email, chat.id, sent.messageId)
  return { chatId: chat.id, first }
}

async function treeOf(team: SpecsTeam, projectId: string): Promise<Record<string, string | null>> {
  const { items } = await clientOf(team).call('specs.features.tree', { params: { orgId: team.orgId, projectId } })
  const titles = new Map(items.map((f) => [f.id, f.title]))
  return Object.fromEntries(items.map((f) => [f.title, f.parentId ? (titles.get(f.parentId) ?? f.parentId) : null]))
}

const FIXTURE_TREE = {
  'Card payments': null,
  Checkout: null,
  'Event page': null,
  'Seat map': 'Event page',
  'Paying for tickets': null,
  'Promo codes': null,
  Refunds: null,
  'Saved cards': null,
  'Ticket transfers': null,
}

async function pendingOn(team: SpecsTeam, documentId: string) {
  return (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items as Array<{ source: string }>
}

test.describe('Organise features with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test("GRN-5.1: an Admin's run: the trees and the changes as nested lists, the card answered by keyboard, the proposals listed and nothing moved; a reload keeps them; 320 px; axe", async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(600_000)
    const { model, script } = await organiseModel(scriptedModel)
    const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'editor' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const o = await setUp(team, ADMIN, 'admin', fakeGithub)
    expect(await treeOf(team, o.project.projectId), 'the fixture tree').toEqual(FIXTURE_TREE)

    script.turn = firstTurn(o)
    const { chatId, first } = await ask(team, o, ADMIN)
    expect(first.questions?.map((q) => q.text)).toEqual(['Shall I propose these changes?'])
    expect(first.proposals, 'nothing proposed before the card').toEqual([])

    const page = team.people[ADMIN]!.page
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`${specsPaths.project(team.orgSlug, o.project.key)}/ask`)
    await page.locator(`[data-chat-item="${chatId}"]`).click()
    const shown = answer(page).last()
    await expect(card(page)).toHaveAttribute('data-questions-state', 'open', { timeout: 30_000 })
    // the three sections: headings, the numbered changes, the proposed tree nested three levels deep
    await expect(shown.locator('[data-answer-body] [role="heading"]')).toHaveText(['Current tree', 'Changes', 'Proposed tree'])
    const changes = shown.locator('ol > li')
    await expect(changes).toHaveCount(4)
    await expect(changes.nth(2)).toContainText('a card is saved "when they pay" 💳')
    await expect(shown.locator('ul > li').filter({ hasText: '払い戻し' })).toHaveCount(1)
    const listAfter = (heading: string) => shown.getByRole('heading', { name: heading, exact: true }).locator('xpath=following-sibling::*[1][self::ul]')
    const current = listAfter('Current tree')
    await expect(current.locator(':scope > li')).toHaveCount(8)
    await expect(current.locator(':scope > li').filter({ hasText: 'Event page' }).locator(':scope > ul > li')).toHaveText('Seat map')
    const proposed = listAfter('Proposed tree')
    await expect(proposed.locator(':scope > li')).toHaveCount(4)
    const checkout = proposed.locator(':scope > li').filter({ hasText: 'Checkout' })
    await expect(checkout.locator(':scope > ul > li')).toHaveCount(2)
    const saved = checkout.locator(':scope > ul > li > ul > li')
    await expect(saved).toHaveText('Saved cards')
    const x = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!.x
    const level1 = await x(checkout.locator('strong').first())
    const level2 = await x(checkout.locator(':scope > ul > li > strong').first())
    const level3 = await x(saved.locator('strong'))
    expect(level2, 'each level further in').toBeGreaterThan(level1)
    expect(level3, 'each level further in').toBeGreaterThan(level2)
    // the card: three options, Apply all recommended
    await expect(card(page).locator('[data-question-option^="q1:"]').filter({ hasNot: page.locator('[data-question-other-text]') })).toHaveCount(4)
    for (const label of ['Apply all', 'Apply some', 'Change the structure']) await expect(card(page)).toContainText(label)
    await expect(card(page).locator('[data-question-option="q1:a"]')).toContainText(`Apply all ${en('specs.agent.chat.questions.recommended')}`)
    await expectNoSeriousViolations(page)

    // 320 px: nothing scrolls sideways, the deepest feature and the card fit
    await page.setViewportSize({ width: 320, height: 720 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(1)
    await saved.scrollIntoViewIfNeeded()
    const deepest = (await saved.boundingBox())!
    expect(deepest.x + deepest.width, 'Saved cards fits 320 px').toBeLessThanOrEqual(320)
    const cardBox = (await card(page).boundingBox())!
    expect(cardBox.x + cardBox.width, 'the card fits 320 px').toBeLessThanOrEqual(320)

    // answered by keyboard: Space on Apply all, Tab to Submit, Enter; the next turn makes the proposals
    script.turn = applyAllTurn(o, CLOSING)
    const applyAll = card(page).locator('[data-question-option="q1:a"] input')
    await applyAll.focus()
    await page.keyboard.press('Space')
    await expect(applyAll).toBeChecked()
    const submit = card(page).locator('[data-questions-submit]')
    for (let i = 0; i < 10 && !(await submit.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
    await expect(submit).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(card(page)).toHaveAttribute('data-questions-state', 'answered', { timeout: 30_000 })
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(answer(page).last()).toHaveAttribute('data-answer-status', 'done', { timeout: 300_000 })
    await expect(answer(page).last()).toContainText('nothing changes until you apply them')

    // the three moves and the delete, each with its Apply button; the two suggestions wait in Card payments
    const proposals = page.locator('[data-chat-proposal]')
    await expect(proposals).toHaveCount(4)
    // each proposal's summary (its first line), then what the platform says it does
    const lines = (await proposals.evaluateAll((els) => els.map((el) => [...el.querySelectorAll(':scope > p')].map((p) => p.textContent ?? '').slice(0, 2)))).sort((a, b) => a[0]!.localeCompare(b[0]!))
    expect(lines).toEqual([
      ['Delete Paying for tickets: merged into Card payments', 'Delete the document Paying for tickets'],
      ['Move Card payments under Checkout', 'Move Card payments under Checkout'],
      ['Move Promo codes under Checkout', 'Move Promo codes under Checkout'],
      ['Move Saved cards under Card payments', 'Move Saved cards under Card payments'],
    ])
    await expect(page.locator('[data-proposal-apply]')).toHaveCount(4)
    expect((await pendingOn(team, o.id('card-payments'))).map((s) => s.source)).toEqual(['agent', 'agent'])
    expect(await treeOf(team, o.project.projectId), 'nothing moved or deleted until a person applies it').toEqual(FIXTURE_TREE)
    expect(script.results.filter((r) => /"error"|forbidden|not_found|invalid_input/.test(r)), 'every call accepted').toEqual([])
    await expectNoSeriousViolations(page)

    // a reload keeps the answered card and the proposals
    await page.reload()
    if ((await page.locator('[data-chat-proposal]').count()) === 0) await page.locator(`[data-chat-item="${chatId}"]`).click()
    await expect(page.locator('[data-chat-proposal]')).toHaveCount(4, { timeout: 30_000 })
    await expect(page.locator('[data-chat-questions]').first()).toHaveAttribute('data-questions-state', 'answered')
  })

  test("GRN-5.1: an Editor's run with a feature deleted meanwhile: its move answers not_found, the delete forbidden, the rest is proposed; the kill switch refuses the skill", async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(600_000)
    const { model, script } = await organiseModel(scriptedModel)
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const o = await setUp(team, EDITOR, 'editor', fakeGithub)

    script.turn = firstTurn(o)
    const { chatId, first } = await ask(team, o, EDITOR)
    expect(first.questions?.length).toBe(1)
    // the owner deletes Saved cards while the card is open
    await clientOf(team).call('specs.projectDocs.delete', { params: { orgId: team.orgId, documentId: o.id('saved-cards') } })

    script.turn = applyAllTurn(o, 'Saved cards was deleted meanwhile, so its move was not proposed. Only an Admin or Owner may delete a feature: Paying for tickets stays until one deletes it.')
    const client = clientOf(team, team.people[EDITOR]!)
    const question = first.questions![0]!
    const apply = question.kind === 'choice' ? question.options.find((x) => x.label === 'Apply all')! : null
    expect(apply, 'the card offers Apply all').toBeTruthy()
    const sent = await client.call(
      'specs.agentChats.send',
      { params: { orgId: team.orgId, chatId }, body: { answers: { messageId: first.id, skipped: false, answers: [{ questionId: question.id, optionId: apply!.id }] } } },
      { idempotencyKey: crypto.randomUUID() },
    )
    const second = await untilDone(team, EDITOR, chatId, sent.messageId)
    // the six calls' results, in order: two suggestions, two moves accepted, the deleted feature's move not found, the delete forbidden
    expect(script.results).toHaveLength(6)
    expect(script.results[3]).toMatch(/not_found/)
    expect(script.results[5]).toMatch(/forbidden/)
    expect(script.results[5]).toContain('a project Admin or Owner may')
    expect(script.results.filter((r) => /not_found|forbidden/.test(r))).toHaveLength(2)
    expect(second.proposals.map((p) => p.summary).sort()).toEqual(['Move Card payments under Checkout', 'Move Promo codes under Checkout'])
    expect((await pendingOn(team, o.id('card-payments'))).length).toBe(2)
    expect(second.text).toContain('Paying for tickets stays until one deletes it')

    // the kill switch: a question that chooses the skill is refused; one without a skill still goes
    await setFlag('specs.agent_chat_skills', '--deny-org', team.orgSlug)
    try {
      const skillId = o.project.skills['organise-features']!.id
      const { chat: other } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: o.project.projectId }, body: {} }, { idempotencyKey: crypto.randomUUID() })
      await expect(async () => {
        const code = await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: other.id }, body: { text: QUESTION, skillId } }, { idempotencyKey: crypto.randomUUID() }).then(
          () => 'sent',
          (error: { code?: string }) => error.code,
        )
        expect(code).toBe('feature_disabled')
      }).toPass({ timeout: 60_000 })
    } finally {
      await setFlag('specs.agent_chat_skills', '--remove-deny-org', team.orgSlug)
    }
  })
})
