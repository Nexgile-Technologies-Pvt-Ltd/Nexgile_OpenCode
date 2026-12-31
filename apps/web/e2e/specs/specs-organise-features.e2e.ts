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
 * GRN-5.2 (#686) applies them, end to end:
 *
 * - **The Admin applies the proposals one at a time**, on the same fixture: nothing moves until each is applied. Each
 *   move asks in a dialog naming the feature and where it goes (Cancel moves nothing; the confirmation by keyboard, a
 *   double click asking once); the Features page open in another tab follows each move; the two suggestions are
 *   accepted in Card payments; the delete of Paying for tickets asks, Cancel keeps it, and the confirmation deletes it.
 *   The tree is then the proposed tree of the answer.
 * - **Rename, split and Change the structure**, on a small Tool library chosen with "/" in the question box: Change the
 *   structure asks again and proposes nothing; after Apply all, a double click renames Borrowing once, and the move
 *   proposed under Borrowing then names it Lending on its card and in its dialog (it named Borrowing when proposed);
 *   Create makes Tool photos under Tool catalogue with its sections as suggestions; the delete of Loans is confirmed.
 *   axe, and 320 px without a sideways scroll.
 * - **Roles, and a move the tree no longer allows**: an Editor's Apply all gets the rename, the move and the new
 *   feature, the delete refused for their role; a Viewer's gets nothing; once Borrowing was put under Due-date
 *   reminders meanwhile, the Editor's move of Due-date reminders under Borrowing says why it cannot be made (it said
 *   "Something went wrong"), and nothing moves.
 *
 * Firefox and WebKit run where the run has them (a Claude Code web session has Chromium alone).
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
import { answerQuestions } from './support/question-card.ts'
import { buildSkillProject, type BuiltSkillProject } from './support/skill-projects.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, isInDepth, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const TEST_MODEL_KEY = 'e2e-fake-model-key'
const QUESTION = 'Organise our features.'

const answer = (page: Page) => page.locator('[data-chat-message="agent"]')
const card = (page: Page) => page.locator('[data-chat-questions]').last()

// ── the scripted model ──────────────────────────────────────────────────────

type Call = [tool: string, args: Record<string, unknown>]
interface Step {
  text?: string
  calls?: Call[]
  /** The step that reads the writing rules: what they say is not among `script.results`. */
  isRules?: true
}

/** A turn that writes on a feature reads the rules for requirements first (DPH-4: in full depth a write is refused with `rules_not_read` until then). */
const readingRules = (project: string): Step => ({ calls: [['read_skill', { project, skill: 'requirements-writing-rules' }]], isRules: true })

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
      if (at > 0) script.results = toolResults(body).slice(script.turn[0]?.isRules ? 1 : 0)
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
    readingRules(o.project.key),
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
    // and a place for own words: an option "Other", or its own field where one question comes at a time (EAS-2)
    await expect(card(page).locator('[data-question-option^="q1:"], [data-course-own]').filter({ hasNot: page.locator('[data-question-other-text]') })).toHaveCount(4)
    for (const label of ['Apply all', 'Apply some', 'Change the structure']) await expect(card(page)).toContainText(label)
    await expect(card(page).locator('[data-question-option="q1:a"]')).toContainText(new RegExp(`Apply all\\s*${en('specs.agent.chat.questions.recommended')}`))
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
    const submit = card(page).locator('[data-questions-submit], [data-course-take]')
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

// ── GRN-5.2: applying the proposals ─────────────────────────────────────────

/** The tree of the Admin's answer ("### Proposed tree"), as `treeOf` gives it. */
const PROPOSED_TREE = {
  Checkout: null,
  'Card payments': 'Checkout',
  'Saved cards': 'Card payments',
  'Promo codes': 'Checkout',
  'Event page': null,
  'Seat map': 'Event page',
  Refunds: null,
  'Ticket transfers': null,
}

const proposalOf = (page: Page, summary: string) => page.locator('[data-chat-proposal]').filter({ has: page.locator(':scope > p', { hasText: new RegExp(`^${summary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) })
const dialogOf = (page: Page) => page.locator('[data-settings-dialog="agent-chat-proposal"]')
const featuresPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/features`
const featureRow = (page: Page, name: string) => page.locator(`[data-feature-row="${name}"]`)

/** Answers the card of `first` with its option `label`, as `email` (the API's own call, as the page sends it). */
async function answerCard(team: SpecsTeam, email: string, chatId: string, first: AgentChatMessage, label: string, note?: string): Promise<AgentChatMessage> {
  const client = clientOf(team, team.people[email]!)
  const question = first.questions![0]!
  const option = question.kind === 'choice' ? question.options.find((x) => x.label === label) : null
  expect(option, `the card offers ${label}`).toBeTruthy()
  const sent = await client.call(
    'specs.agentChats.send',
    { params: { orgId: team.orgId, chatId }, body: { answers: { messageId: first.id, skipped: false, answers: [{ questionId: question.id, optionId: option!.id }], ...(note ? { note } : {}) } } },
    { idempotencyKey: crypto.randomUUID() },
  )
  return untilDone(team, email, chatId, sent.messageId)
}

/** Opens the chat on the project's Agent page, its proposals shown. */
async function openChat(page: Page, team: SpecsTeam, key: string, chatId: string, proposals: number): Promise<void> {
  await page.goto(`${specsPaths.project(team.orgSlug, key)}/ask`)
  await page.locator(`[data-chat-item="${chatId}"]`).click()
  await expect(page.locator('[data-chat-proposal]')).toHaveCount(proposals, { timeout: 30_000 })
}

/** Presses a move's or a delete's button and confirms in its dialog. */
async function confirmed(page: Page, summary: string): Promise<void> {
  await proposalOf(page, summary).locator('[data-proposal-apply]').click()
  await dialogOf(page).locator('button[type="submit"]').click()
  await expect(proposalOf(page, summary).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
}

/** GRN-5.2's Tool library: four features, Borrowing and Loans overlapping, the photos of a tool in Tool catalogue. */
const LIBRARY = {
  borrowing: { title: 'Borrowing', markdown: ['# Borrowing', '', '## Overview', '', 'A neighbour borrows a tool from its owner.', '', '## Requirements', '', '- A neighbour asks for a tool, and its owner is told.', ''].join('\n') },
  loans: { title: 'Loans', markdown: ['# Loans', '', '## Overview', '', 'A tool lent out is a loan until it comes back.', '', '## Requirements', '', '- A loan ends when the tool comes back.', ''].join('\n') },
  'due-date-reminders': { title: 'Due-date reminders', markdown: ['# Due-date reminders', '', '## Overview', '', 'A reminder the day before a loan is due.', ''].join('\n') },
  'tool-catalogue': { title: 'Tool catalogue', markdown: ['# Tool catalogue', '', '## Overview', '', 'Every tool a neighbour lends.', '', '## Requirements', '', '- An owner adds a tool, and it is listed.', '- An owner adds a photo of a tool, and it shows on the tool page.', ''].join('\n') },
} as const
type LibraryFeature = keyof typeof LIBRARY
const LIBRARY_TREE = { Borrowing: null, Loans: null, 'Due-date reminders': null, 'Tool catalogue': null }
const PHOTO_LINE = '- An owner adds a photo of a tool, and it shows on the tool page.'
const PHOTOS_MARKDOWN = ['## Overview', '', 'The photos of a tool.', '', '## Requirements', '', PHOTO_LINE, ''].join('\n')
const LIBRARY_SUMMARIES = { rename: 'Rename Borrowing to Lending', move: 'Move Due-date reminders under Borrowing', remove: 'Delete Loans: merged into Borrowing', create: 'Add Tool photos under Tool catalogue' }

async function toolLibrary(team: SpecsTeam, key: string): Promise<{ projectId: string; id: Record<LibraryFeature, string> }> {
  const project = await createProject(team, { name: 'Tool library', key })
  await addProjectMember(team, project.id, ADMIN, 'admin')
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const id = {} as Record<LibraryFeature, string>
  for (const [name, f] of Object.entries(LIBRARY) as Array<[LibraryFeature, (typeof LIBRARY)[LibraryFeature]]>) {
    const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name, title: f.title } })
    await seedDocument(team, doc.id, f.markdown)
    id[name] = doc.id
  }
  return { projectId: project.id, id }
}

const librarySections = (changes: string[], proposed: string[]) =>
  [
    '### Current tree',
    ['- **Borrowing**', '- **Loans**', '- **Due-date reminders**', '- **Tool catalogue**'].join('\n'),
    '### Changes',
    changes.join('\n'),
    '### Proposed tree',
    proposed.join('\n'),
  ].join('\n\n')
const LIBRARY_CHANGES = [
  '1. Merge **Loans** into **Borrowing**: a loan is "a tool lent out".',
  '2. Move **Due-date reminders** under **Borrowing**: a reminder is for "a loan".',
  '3. Rename **Borrowing** to **Lending**: owners lend 🔧.',
  '4. Split **Tool catalogue** into **Tool catalogue** and **Tool photos**: "a photo of a tool".',
]
const LIBRARY_PROPOSED = ['- **Lending**', '  - **Due-date reminders**', '- **Tool catalogue**', '  - **Tool photos**']

/** The calls of an Apply all on the Tool library: a split, a merge with its delete, a move and a rename (the skill's order). */
function libraryApplyAll(id: Record<LibraryFeature, string>): Call[] {
  return [
    ['propose_document', { type: 'feature', title: 'Tool photos', parent: 'tool-catalogue', markdown: PHOTOS_MARKDOWN, summary: LIBRARY_SUMMARIES.create }],
    ['suggest_spec_change', { document: id['tool-catalogue'], kind: 'delete', quote: { exact: PHOTO_LINE }, note: 'Split: this requirement moves to Tool photos.' }],
    ['suggest_spec_change', { document: id.borrowing, kind: 'insert', quote: { exact: '- A neighbour asks for a tool, and its owner is told.' }, text: '\n- A loan ends when the tool comes back.', note: 'From Loans, merged into this feature.' }],
    ['propose_delete', { document: id.loans, summary: LIBRARY_SUMMARIES.remove }],
    ['propose_move', { feature: id['due-date-reminders'], parent: id.borrowing, summary: LIBRARY_SUMMARIES.move }],
    ['propose_rename', { document: id.borrowing, title: 'Lending', summary: LIBRARY_SUMMARIES.rename }],
  ]
}

test.describe('GRN-5.2: applying a reorganisation, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('the Admin applies the proposals one at a time: each move and the delete asked and confirmed, Cancel changes nothing, the Features page follows; the tree is then the proposed tree', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(600_000)
    const { model, script } = await organiseModel(scriptedModel)
    const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'editor' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const o = await setUp(team, ADMIN, 'admin', fakeGithub)
    const projectId = o.project.projectId
    script.turn = firstTurn(o)
    const { chatId, first } = await ask(team, o, ADMIN)
    script.turn = applyAllTurn(o, CLOSING)
    const second = await answerCard(team, ADMIN, chatId, first, 'Apply all')
    expect(second.proposals).toHaveLength(4)

    const page = team.people[ADMIN]!.page
    await openChat(page, team, o.project.key, chatId, 4)
    expect(await treeOf(team, projectId), 'nothing moved before a person applies it').toEqual(FIXTURE_TREE)
    // the Features page in a second tab follows each change
    const features = await page.context().newPage()
    await features.goto(featuresPage(team, o.project.key))
    await expect(featureRow(features, 'card-payments')).toHaveAttribute('aria-level', '1', { timeout: 30_000 })

    // Card payments under Checkout: the dialog names both; Cancel moves nothing; the confirmation, by keyboard, moves it
    const cardMove = proposalOf(page, 'Move Card payments under Checkout')
    await cardMove.locator('[data-proposal-apply]').click()
    await expect(dialogOf(page)).toContainText(en('specs.agent.chat.confirm.moveTitle', { label: 'Card payments' }))
    await expect(dialogOf(page)).toContainText(en('specs.agent.chat.confirm.moveUnder', { to: 'Checkout' }))
    await expectNoSeriousViolations(page, { include: '[data-settings-dialog="agent-chat-proposal"]' })
    await dialogOf(page).getByRole('button', { name: en('cloud.common.cancel') }).click()
    await expect(dialogOf(page)).toHaveCount(0)
    await expect(cardMove.locator('[data-proposal-apply]')).toBeVisible()
    expect(await treeOf(team, projectId)).toEqual(FIXTURE_TREE)
    // by keyboard: Escape closes the dialog and moves nothing either; then Enter on the button and on the confirmation
    await cardMove.locator('[data-proposal-apply]').focus()
    await page.keyboard.press('Enter')
    await expect(dialogOf(page)).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(dialogOf(page)).toHaveCount(0)
    await expect(cardMove.locator('[data-proposal-apply]')).toBeVisible()
    expect(await treeOf(team, projectId)).toEqual(FIXTURE_TREE)
    await cardMove.locator('[data-proposal-apply]').focus()
    await page.keyboard.press('Enter')
    await dialogOf(page).locator('button[type="submit"]').focus()
    await page.keyboard.press('Enter')
    await expect(cardMove.locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    expect((await treeOf(team, projectId))['Card payments']).toBe('Checkout')
    await expect(featureRow(features, 'card-payments')).toHaveAttribute('aria-level', '2', { timeout: 30_000 })

    // Saved cards under Card payments: a double click asks once
    const savedMove = proposalOf(page, 'Move Saved cards under Card payments')
    await savedMove.locator('[data-proposal-apply]').dblclick()
    await expect(dialogOf(page)).toHaveCount(1)
    await dialogOf(page).locator('button[type="submit"]').click()
    await expect(savedMove.locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    await confirmed(page, 'Move Promo codes under Checkout')
    await expect(featureRow(features, 'saved-cards')).toHaveAttribute('aria-level', '3', { timeout: 30_000 })

    // the merge: the two suggestions accepted in Card payments; only then its text holds what Paying for tickets said
    const cardId = o.id('card-payments')
    expect(await storedMarkdown(team, cardId)).not.toContain('American Express')
    await features.goto(`${featuresPage(team, o.project.key)}/card-payments`)
    await expect(features.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await openPanel(features, 'suggestions')
    const accept = features.locator('[data-suggestion-source="agent"] [data-suggestion-accept]')
    await expect(accept).toHaveCount(2, { timeout: 30_000 })
    await accept.first().click()
    await expect(accept).toHaveCount(1)
    await accept.first().click()
    await expect(accept).toHaveCount(0)
    await expect.poll(async () => await storedMarkdown(team, cardId), { timeout: 30_000 }).toContain('American Express cards are accepted too.')

    // the delete asks, naming Paying for tickets; Cancel keeps it; the confirmation deletes it
    const remove = proposalOf(page, 'Delete Paying for tickets: merged into Card payments')
    await remove.locator('[data-proposal-apply]').click()
    await expect(dialogOf(page)).toContainText('Paying for tickets')
    await dialogOf(page).getByRole('button', { name: en('cloud.common.cancel') }).click()
    expect(await treeOf(team, projectId)).toHaveProperty('Paying for tickets')
    await confirmed(page, 'Delete Paying for tickets: merged into Card payments')

    // the tree is the answer's proposed tree; no button is left; the Features page shows it
    expect(await treeOf(team, projectId)).toEqual(PROPOSED_TREE)
    await expect(page.locator('[data-proposal-apply]')).toHaveCount(0)
    await expect(page.locator('[data-proposal-applied]')).toHaveCount(4)
    await expectNoSeriousViolations(page)
    await features.goto(featuresPage(team, o.project.key))
    await expect(featureRow(features, 'saved-cards')).toHaveAttribute('aria-level', '3', { timeout: 30_000 })
    await expect(featureRow(features, 'promo-codes')).toHaveAttribute('aria-level', '2')
    await expect(featureRow(features, 'paying-for-tickets')).toHaveCount(0)
    await features.close()
  })

  test('chosen with "/": Change the structure asks again and proposes nothing; after Apply all a double click renames once and the move then names the new title; Create makes the split feature under its parent; the delete is confirmed; 320 px', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    const { model, script } = await organiseModel(scriptedModel)
    const team = await specsTeam(browser, [
      { email: ADMIN, orgRole: 'editor' },
      { email: EDITOR, orgRole: 'editor' },
      { email: VIEWER, orgRole: 'viewer' },
    ])
    allowNetworkChanges(team, consoleGuard)
    // the second click of the double click is answered 409, as it should be (the test's checks say what it did)
    team.people[ADMIN]!.consoleGuard.allow(/\/agent-chats\/[^/]+\/messages\/[^/]+\/apply$/)
    await shareConnection(team, model)
    const lib = await toolLibrary(team, 'TL')
    const projectId = lib.projectId
    expect(await treeOf(team, projectId)).toEqual(LIBRARY_TREE)
    const page = team.people[ADMIN]!.page
    await page.goto(`${specsPaths.project(team.orgSlug, 'TL')}/ask`)

    // the skill chosen with "/" in the question box, then the question
    script.turn = [{ text: librarySections(LIBRARY_CHANGES, LIBRARY_PROPOSED), calls: [ORGANISE_CARD] }]
    const box = page.locator('[data-agent-chat] [data-chat-question]')
    await box.click()
    await box.pressSequentially('/organise')
    await box.press('Enter')
    await expect(page.locator('[data-agent-chat] [data-chat-skill="organise-features"]')).toBeVisible()
    await box.pressSequentially(QUESTION)
    await page.locator('[data-agent-chat] [data-chat-send]').click()
    await expect(card(page)).toHaveAttribute('data-questions-state', 'open', { timeout: 300_000 })
    await expect(answer(page).last()).toHaveAttribute('data-answer-status', 'done')
    await expect(page.locator('[data-chat-proposal]')).toHaveCount(0)

    // Change the structure, with a note: the sections again and a new card; still nothing proposed
    script.turn = [{ text: librarySections(LIBRARY_CHANGES.slice(0, 3), ['- **Lending**', '  - **Due-date reminders**', '- **Tool catalogue**']), calls: [ORGANISE_CARD] }]
    const isOneByOne = (await card(page).locator('[data-one-question]').count()) > 0
    if (!isOneByOne) await card(page).locator('[data-question-option="q1:c"] input').check()
    // one question at a time takes an option or own words, and has no note beside the option (EAS-2)
    await card(page).locator('[data-questions-note], [data-course-own]').fill(isOneByOne ? 'Change the structure: keep the photos in the catalogue for now 📷' : 'Keep the photos in the catalogue for now 📷')
    await card(page).locator('[data-questions-submit], [data-course-take]').click()
    await expect(page.locator('[data-chat-questions]')).toHaveCount(2, { timeout: 300_000 })
    await expect(card(page)).toHaveAttribute('data-questions-state', 'open')
    await expect(page.locator('[data-chat-questions]').first()).toHaveAttribute('data-questions-state', 'answered')
    await expect(page.locator('[data-chat-proposal]')).toHaveCount(0)
    expect(await treeOf(team, projectId)).toEqual(LIBRARY_TREE)

    // Apply all: the six calls accepted, four proposals and three suggestions; nothing renamed, moved, made or deleted
    script.turn = [readingRules('TL'), { calls: libraryApplyAll(lib.id) }, { text: 'I proposed the changes; nothing changes until you apply them.' }]
    await answerQuestions(card(page), { q1: 'a' })
    await expect(page.locator('[data-chat-proposal]')).toHaveCount(4, { timeout: 300_000 })
    await expect(answer(page).last()).toHaveAttribute('data-answer-status', 'done')
    expect(script.results.filter((r) => /"error"|forbidden|not_found|invalid_input/.test(r)), 'every call accepted').toEqual([])
    expect(await treeOf(team, projectId)).toEqual(LIBRARY_TREE)
    await expect(proposalOf(page, LIBRARY_SUMMARIES.move)).toContainText(en('specs.agent.chat.proposal.move', { label: 'Due-date reminders', to: 'Borrowing' }))

    // rename, a double click: one rename; the move then names Borrowing by its new title, on its card and in its dialog
    const rename = proposalOf(page, LIBRARY_SUMMARIES.rename)
    await rename.locator('[data-proposal-apply]').dblclick()
    await expect(rename.locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    expect(await treeOf(team, projectId)).toEqual({ Lending: null, Loans: null, 'Due-date reminders': null, 'Tool catalogue': null })
    const move = proposalOf(page, LIBRARY_SUMMARIES.move)
    await expect(move).toContainText(en('specs.agent.chat.proposal.move', { label: 'Due-date reminders', to: 'Lending' }))
    await move.locator('[data-proposal-apply]').click()
    await expect(dialogOf(page)).toContainText(en('specs.agent.chat.confirm.moveUnder', { to: 'Lending' }))
    await dialogOf(page).locator('button[type="submit"]').click()
    await expect(move.locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })

    // Create: Tool photos under Tool catalogue. In full depth with its text (BIG-2), before that its title only and its sections as suggestions
    const create = proposalOf(page, LIBRARY_SUMMARIES.create)
    await create.locator('[data-proposal-apply]').click()
    await expect(create.locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    const photos = (await clientOf(team).call('specs.features.tree', { params: { orgId: team.orgId, projectId } })).items.find((n) => n.title === 'Tool photos')!
    const withText = await isInDepth(team)
    if (withText) expect(await storedMarkdown(team, photos.id)).toMatch(/^# Tool photos\n\n## Overview\n\nThe photos of a tool\.\n[^]*\n## Requirements\n/)
    else expect(await storedMarkdown(team, photos.id)).toBe('# Tool photos\n')
    const pendingOf = async (documentId: string) => (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
    expect((await pendingOf(photos.id)).map((x) => x.afterText.split('\n')[0])).toEqual(withText ? [] : ['Overview', 'Requirements'])
    expect(await pendingOf(lib.id['tool-catalogue'])).toHaveLength(1)

    // the delete of Loans, confirmed; the tree is the proposed tree; the suggestions wait for the team
    await confirmed(page, LIBRARY_SUMMARIES.remove)
    expect(await treeOf(team, projectId)).toEqual({ Lending: null, 'Due-date reminders': 'Lending', 'Tool catalogue': null, 'Tool photos': 'Tool catalogue' })
    expect(await pendingOf(lib.id.borrowing)).toHaveLength(1)
    await expectNoSeriousViolations(page)

    // 320 px: the answer, its proposals and the cards without a sideways scroll
    await page.setViewportSize({ width: 320, height: 800 })
    await expect(page.locator('[data-proposal-applied]')).toHaveCount(4)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(1)
  })

  test("an Editor's Apply all gets the rename, the move and the new feature, the delete refused for their role; a Viewer's gets nothing; a move the tree no longer allows says why and moves nothing", async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    const { model, script } = await organiseModel(scriptedModel)
    const team = await specsTeam(browser, [
      { email: ADMIN, orgRole: 'editor' },
      { email: EDITOR, orgRole: 'editor' },
      { email: VIEWER, orgRole: 'viewer' },
    ])
    allowNetworkChanges(team, consoleGuard)
    team.people[EDITOR]!.consoleGuard.allow(/\/agent-chats\/[^/]+\/messages\/[^/]+\/apply$/)
    await shareConnection(team, model)
    const lib = await toolLibrary(team, 'TR')
    const calls = libraryApplyAll(lib.id).filter(([tool]) => tool.startsWith('propose_'))
    const askAs = async (email: string) => {
      const page = team.people[email]!.page
      script.turn = [readingRules('TR'), { calls }, { text: 'I proposed what your role allows.' }]
      await page.goto(`${specsPaths.project(team.orgSlug, 'TR')}/ask`)
      await page.locator('[data-agent-chat] [data-chat-question]').fill(`${QUESTION} Apply all of it.`)
      await page.locator('[data-agent-chat] [data-chat-send]').click()
      await expect(answer(page).last()).toHaveAttribute('data-answer-status', 'done', { timeout: 300_000 })
      return { page, results: [...script.results] }
    }

    // the Editor: three proposals; the delete refused, naming who may
    const editor = await askAs(EDITOR)
    expect(editor.results).toHaveLength(4)
    expect(editor.results.filter((r) => /forbidden/.test(r))).toEqual([expect.stringContaining('a project Admin or Owner may')])
    await expect(editor.page.locator('[data-chat-proposal]')).toHaveCount(3)
    await expect(proposalOf(editor.page, LIBRARY_SUMMARIES.remove)).toHaveCount(0)
    await expectNoSeriousViolations(editor.page)

    // the Viewer: every proposal refused, none listed
    const viewer = await askAs(VIEWER)
    expect(viewer.results).toHaveLength(4)
    for (const r of viewer.results) expect(r).toMatch(/forbidden|not allow/i)
    await expect(viewer.page.locator('[data-chat-proposal]')).toHaveCount(0)
    expect(await treeOf(team, lib.projectId)).toEqual(LIBRARY_TREE)

    // Borrowing put under Due-date reminders meanwhile: the Editor's move of Due-date reminders under Borrowing would now
    // put it under itself; refused with why, not "try again", and nothing moves
    await clientOf(team).call('specs.features.move', { params: { orgId: team.orgId, documentId: lib.id.borrowing }, body: { parentId: lib.id['due-date-reminders'] } })
    const moved = { Borrowing: 'Due-date reminders', Loans: null, 'Due-date reminders': null, 'Tool catalogue': null }
    expect(await treeOf(team, lib.projectId)).toEqual(moved)
    await proposalOf(editor.page, LIBRARY_SUMMARIES.move).locator('[data-proposal-apply]').click()
    await dialogOf(editor.page).locator('button[type="submit"]').click()
    await expect(editor.page.locator('[data-chat-problem="specs.agent.chat.errors.treeInvalid"]')).toHaveText(en('specs.agent.chat.errors.treeInvalid'), { timeout: 30_000 })
    await expect(proposalOf(editor.page, LIBRARY_SUMMARIES.move).locator('[data-proposal-applied]')).toHaveCount(0)
    expect(await treeOf(team, lib.projectId)).toEqual(moved)
  })
})
