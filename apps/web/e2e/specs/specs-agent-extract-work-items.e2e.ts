/**
 * WI-1: work items extracted from a design with the agent, from a list the person reviews in the chat. The answers are
 * stored as a turn of the built-in skill Extract work items stores them (written with the stack's own database login,
 * as the GRN-3.1 test ends an answer), so the test needs no runner and no model:
 *
 * - The first answer lists the design's six parts and asks **Create these work items?** (Create, Change, Cancel). Ana
 *   answers Create by keyboard; the answer that follows holds the `propose_work_items` proposal, which names the design
 *   ("6 work items, each linked to …") and lists the items, numbered, each with its purpose, acceptance and out of scope
 *   to open. Nothing exists before Create.
 * - A double click on **Create work items** makes the six items once, in the spec, with their three parts, each with the
 *   design in its Context, made by Ana, and the spec's `tasks.md` gets a line for each with its key (the sync of items
 *   made for a spec); the card says what was made, and still does after a reload.
 * - A second chat that proposes one of them again (made while the first waited) and one new item: Create makes the new
 *   one and names the one left out; nothing is linked twice.
 * - A design deleted after the proposal: Create says it is no longer there, nothing made. A person whose role became
 *   Viewer after the proposal presses Create: refused with why, nothing made.
 * - axe finds nothing serious; at 320 px the list fits the width.
 */
import type { Page } from '@playwright/test'
import type { AgentChatProposal, AgentChatQuestion } from '@nexgile/platform-client'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { editorSpec, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createSpec, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const VIC = 'member@acme.test'

const chat = (page: Page) => page.locator('[data-agent-chat]')
const card = (page: Page) => chat(page).locator('[data-chat-questions]')
const lastAnswer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const proposal = (page: Page) => lastAnswer(page).locator('[data-proposal-kind="work_items"]')

/** The six parts of the design (`## Components and Interfaces`), as the skill would list them. */
const PARTS: Array<{ title: string; purpose: string; acceptance: string[]; outOfScope: string }> = [
  { title: 'Show the cart summary', purpose: 'Buyers see what they pay for before they pay.', acceptance: ['Each line shows the product, quantity and price', 'The total matches the sum of the lines'], outOfScope: 'Discount codes: not in this design.' },
  { title: 'Check the shipping address', purpose: 'Orders reach a real address.', acceptance: ['A missing postcode is refused with why'], outOfScope: '' },
  { title: 'Take card payments', purpose: 'Buyers pay by card.', acceptance: ['A declined card says so and keeps the cart'], outOfScope: 'Other payment methods.' },
  { title: 'Record the order', purpose: 'Each paid cart becomes one order.', acceptance: ['One order per payment, even after a retry'], outOfScope: '' },
  { title: 'Send the confirmation email', purpose: 'Buyers know the order went through. 注文確認 📧', acceptance: ['The email names the order number'], outOfScope: '' },
  { title: 'List past orders', purpose: 'Buyers find what they bought.', acceptance: ['Newest first'], outOfScope: '' },
]

const ASK: AgentChatQuestion[] = [
  { id: 'q1', kind: 'choice', text: 'Create these work items?', options: [{ id: 'a', label: 'Create' }, { id: 'b', label: 'Change' }, { id: 'c', label: 'Cancel' }], recommended: 'a', other: true },
]

/** Runs SQL with the stack's own database login (`infra/.env.local`, never printed); the ids and texts are this test's own. */
async function systemSql(statements: string[]): Promise<string> {
  const code = [
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    'const out = []',
    `for (const q of ${JSON.stringify(statements)}) out.push(await sql.unsafe(q))`,
    'await sql.close()',
    'console.log(JSON.stringify(out))',
  ].join('\n')
  return platformScript(['-e', code])
}

const literal = (s: string) => `'${s.replace(/'/g, "''")}'`

/** The chat's streaming answer ends `done` with `text`, and the card or the proposals the turn stored: the row, then the notification. */
async function finish(chatId: string, text: string, stored: { questions?: readonly AgentChatQuestion[]; proposals?: readonly AgentChatProposal[] }): Promise<void> {
  const sets = [`status = 'done'`, `text = ${literal(text)}`, `seq = seq + 1`, `finished_at = now()`]
  if (stored.questions) sets.push(`questions = ${literal(JSON.stringify(stored.questions))}::jsonb`)
  if (stored.proposals) sets.push(`proposals = ${literal(JSON.stringify(stored.proposals))}::jsonb`)
  await systemSql([
    `with m as (update spec_agent_chat_messages set ${sets.join(', ')}
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}

/** The organisation's shared AI connection, which a question needs (the answers here never reach a model). */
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

/** A chat of `email` in the project with one question sent: its answer streams until `finish` ends it. */
async function askedChat(team: SpecsTeam, email: string, target: EditorSpec, text: string): Promise<string> {
  const client = clientOf(team, team.people[email]!)
  const { chat: made } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: {} }, { idempotencyKey: crypto.randomUUID() })
  await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: made.id }, body: { text } }, { idempotencyKey: crypto.randomUUID() })
  return made.id
}

const extracted = (target: EditorSpec, items: typeof PARTS, summary = 'Work items from the checkout design'): AgentChatProposal => ({
  id: 'p1',
  kind: 'work_items',
  summary,
  specId: target.spec.id,
  source: { documentId: target.documents.design!, title: `${target.spec.title}: Design` },
  items: items.map((p) => ({ title: p.title, purpose: p.purpose, acceptance: p.acceptance, ...(p.outOfScope ? { outOfScope: p.outOfScope } : {}), type: 'feature' as const })),
  applied: null,
})

/** The project's items whose Context links the design, with their three parts. */
async function linkedToDesign(team: SpecsTeam, target: EditorSpec) {
  const client = clientOf(team)
  const { items } = await client.call('specs.workItems.list', { params: { orgId: team.orgId, projectId: target.project.id }, query: { limit: 100 } as never })
  const out: Array<{ key: string; title: string; specId: string | null; purpose: string; acceptance: string[]; outOfScope: string; linkedBy: string | null }> = []
  for (const it of items) {
    const { links } = await client.call('specs.workItems.context', { params: { orgId: team.orgId, key: it.key } })
    const link = links.find((l) => l.kind === 'document' && l.targetId === target.documents.design)
    if (!link) continue
    const full = await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: it.key }, query: {} as never })
    out.push({ key: it.key, title: full.title, specId: full.specId, purpose: full.description.purpose, acceptance: full.description.acceptance, outOfScope: full.description.outOfScope, linkedBy: link.createdBy })
  }
  return out.sort((a, b) => Number(a.key.split('-')[1]) - Number(b.key.split('-')[1]))
}

test('WI-1: Ana answers Create on the card; the list names the design; a double click makes six linked items once; a second run leaves the duplicate out; a viewer is refused; 320 px', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'editor' }])
  await shareConnection(team, model)
  const target = await editorSpec(team, { [ANA]: 'editor', [VIC]: 'editor' }, 'WX')
  const ana = team.people[ANA]!.page
  const askPage = `${specsPaths.project(team.orgSlug, target.project.key)}/ask`

  // a second chat proposes one of the parts again, before the first chat's Create (as two tabs would)
  const later = await askedChat(team, ANA, target, 'Extract work items from the design, with discount codes.')
  await finish(later, 'One part is new since the last run: discount codes.', {
    proposals: [extracted(target, [PARTS[0]!, { title: 'Accept discount codes', purpose: 'Buyers enter a code at checkout.', acceptance: ['An unknown code is refused with why'], outOfScope: '' }], 'Discount codes')],
  })

  // the first answer: the numbered list and the card
  const first = await askedChat(team, ANA, target, 'Extract work items from the design.')
  await finish(first, `From ${target.spec.title}: Design, six work items:\n\n${PARTS.map((p, i) => `${i + 1}. ${p.title}: ${p.purpose}`).join('\n')}`, { questions: ASK })
  // a page load that a runner's network change cut short loads again (openShown, as WI-2's did in CI, #818)
  await openShown(ana, team, askPage, ana.locator(`[data-chat-item="${first}"]`))
  await ana.locator(`[data-chat-item="${first}"]`).click()
  await expect(card(ana)).toHaveAttribute('data-questions-state', 'open', { timeout: 15_000 })
  // the numbered list (Markdown, so the answer shows it as a list)
  await expect(lastAnswer(ana).locator('ol').first().locator('li')).toHaveCount(6)
  await expect(lastAnswer(ana).locator('ol').first().locator('li').nth(5)).toHaveText('List past orders: Buyers find what they bought.')
  await expect(card(ana).locator('[data-question-option="q1:a"]')).toContainText(new RegExp(`Create\\s*${en('specs.agent.chat.questions.recommended')}`))
  // by keyboard: Create, then Submit
  await card(ana).locator('[data-question-option="q1:a"] input').focus()
  await ana.keyboard.press('Space')
  await expect(card(ana).locator('[data-question-option="q1:a"] input')).toBeChecked()
  await card(ana).locator('[data-questions-submit]').focus()
  await ana.keyboard.press('Enter')
  await expect(card(ana)).toHaveAttribute('data-questions-state', 'answered', { timeout: 30_000 })
  // nothing exists before Create
  expect(await linkedToDesign(team, target)).toEqual([])

  // the answer the card started: the proposal
  await finish(first, 'Here they are. Press Create work items to make them.', { proposals: [extracted(target, PARTS)] })
  await expect(proposal(ana)).toBeVisible({ timeout: 30_000 })
  await expect(proposal(ana)).toContainText(en('specs.agent.chat.proposal.workItemsFrom_other', { count: 6, title: `${target.spec.title}: Design` }))
  const items = proposal(ana).locator('[data-proposal-item]')
  await expect(items).toHaveCount(6)
  await expect(items.nth(4).locator('summary')).toHaveText('Send the confirmation email')
  // an item opens by keyboard: its purpose, acceptance and out of scope
  await items.nth(0).locator('summary').focus()
  await ana.keyboard.press('Enter')
  await expect(items.nth(0).locator('details')).toHaveAttribute('open', '')
  await expect(items.nth(0).locator('[data-proposal-item-purpose]')).toContainText(PARTS[0]!.purpose)
  await expect(items.nth(0).locator('[data-proposal-item-acceptance] li')).toHaveText(PARTS[0]!.acceptance)
  await expect(items.nth(0).locator('[data-proposal-item-out-of-scope]')).toContainText(PARTS[0]!.outOfScope)
  await expect(items.nth(1).locator('[data-proposal-item-out-of-scope]')).toHaveCount(0)
  await expectNoSeriousViolations(ana)

  // at 320 px the list fits the width, nothing scrolls sideways
  const wide = ana.viewportSize()!
  await ana.setViewportSize({ width: 320, height: 720 })
  // the page lays out at the new width a frame or more later: read until it has (once read at the old width, 1,127 px)
  await expect.poll(async () => {
    const box = await proposal(ana).boundingBox()
    return box ? box.x + box.width : Number.POSITIVE_INFINITY
  }, { message: 'the proposal fits 320 px' }).toBeLessThanOrEqual(320)
  await expect.poll(() => ana.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: 'no sideways scroll' }).toBeLessThanOrEqual(1)
  await expectNoSeriousViolations(ana)
  await ana.setViewportSize(wide)

  // a double click makes the items once
  await proposal(ana).locator('[data-proposal-apply]').dblclick()
  await expect(proposal(ana).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
  const made = await linkedToDesign(team, target)
  expect(made.map((m) => m.title)).toEqual(PARTS.map((p) => p.title))
  expect(made.map((m) => ({ specId: m.specId, purpose: m.purpose, acceptance: m.acceptance, outOfScope: m.outOfScope }))).toEqual(
    PARTS.map((p) => ({ specId: target.spec.id, purpose: p.purpose, acceptance: p.acceptance, outOfScope: p.outOfScope })),
  )
  expect(new Set(made.map((m) => m.linkedBy))).toEqual(new Set([userIdOf(team, ANA)]))
  // the spec's task list gets a line for each, with its key, as for any item made for a spec: the two stay in step
  const tasks = await untilStored(team, target.documents.tasks!, (md) => made.every((m) => md.includes(`_Item: ${m.key}_`)), 'a task line for each item', 60_000)
  for (const p of PARTS) expect(tasks).toContain(p.title)
  await expect(proposal(ana).locator('[data-proposal-applied]')).toHaveText(en('specs.agent.chat.proposal.created', { keys: made.map((m) => m.key).join(', ') }))
  await expect(proposal(ana).locator('[data-proposal-apply]')).toHaveCount(0)

  // a reload keeps what was made
  await reloadShown(ana, team, ana.locator(`[data-chat-item="${first}"]`))
  await ana.locator(`[data-chat-item="${first}"]`).click()
  await expect(proposal(ana).locator('[data-proposal-applied]')).toHaveText(en('specs.agent.chat.proposal.created', { keys: made.map((m) => m.key).join(', ') }), { timeout: 15_000 })

  // the second chat: the new item is made, the one an item linked to the design has by now is left out and named
  await ana.locator(`[data-chat-item="${later}"]`).click()
  await expect(proposal(ana).locator('[data-proposal-item]')).toHaveCount(2, { timeout: 15_000 })
  await proposal(ana).locator('[data-proposal-apply]').click()
  await expect(proposal(ana).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
  const after = await linkedToDesign(team, target)
  expect(after.map((m) => m.title)).toEqual([...PARTS.map((p) => p.title), 'Accept discount codes'])
  await expect(proposal(ana).locator('[data-proposal-applied]')).toHaveText(
    `${en('specs.agent.chat.proposal.created', { keys: after[6]!.key })} ${en('specs.agent.chat.proposal.duplicates_one', { count: 1, keys: made[0]!.key })}`,
  )
  await expectNoSeriousViolations(ana)

  // the design of another spec, deleted after the agent proposed: Create says so and makes nothing
  const doomed = await createSpec(team, target.project.id, { name: 'Returns', type: 'feature' })
  const gone: EditorSpec = { project: target.project, spec: doomed, documents: Object.fromEntries(doomed.documents.map((d) => [d.kind, d.id])) }
  const goneChat = await askedChat(team, ANA, target, 'Extract work items from the returns design.')
  await finish(goneChat, 'Here they are.', { proposals: [extracted(gone, [{ title: 'Never made', purpose: 'x', acceptance: ['y'], outOfScope: '' }])] })
  await clientOf(team).call('specs.specs.delete', { params: { orgId: team.orgId, specId: doomed.id } })
  team.people[ANA]!.consoleGuard.allow(new RegExp(`/agent-chats/${goneChat}/messages/[^/]+/apply`))
  // the list shows a chat made elsewhere after a reload
  await reloadShown(ana, team, ana.locator(`[data-chat-item="${goneChat}"]`))
  await ana.locator(`[data-chat-item="${goneChat}"]`).click()
  await proposal(ana).locator('[data-proposal-apply]').click()
  await expect(chat(ana).locator('[data-chat-problem="specs.agent.chat.errors.applyGone"]')).toHaveText(en('specs.agent.chat.errors.applyGone'), { timeout: 15_000 })
  await expect(proposal(ana).locator('[data-proposal-applied]')).toHaveCount(0)

  // Vic's role became Viewer after the agent proposed: Create is refused with why and makes nothing
  const vicChat = await askedChat(team, VIC, target, 'Extract work items from the design.')
  await finish(vicChat, 'Here they are.', { proposals: [extracted(target, [{ title: 'Not for viewers', purpose: 'x', acceptance: ['y'], outOfScope: '' }])] })
  await addProjectMember(team, target.project.id, VIC, 'viewer')
  const vic = team.people[VIC]!.page
  team.people[VIC]!.consoleGuard.allow(new RegExp(`/agent-chats/${vicChat}/messages/[^/]+/apply`))
  await openShown(vic, team, askPage, vic.locator(`[data-chat-item="${vicChat}"]`))
  await vic.locator(`[data-chat-item="${vicChat}"]`).click()
  await expect(proposal(vic).locator('[data-proposal-apply]')).toBeVisible({ timeout: 15_000 })
  await proposal(vic).locator('[data-proposal-apply]').click()
  await expect(chat(vic).locator('[data-chat-problem="specs.agent.chat.errors.applyForbidden"]')).toHaveText(en('specs.agent.chat.errors.applyForbidden'), { timeout: 15_000 })
  await expect(proposal(vic).locator('[data-proposal-applied]')).toHaveCount(0)
  const titles = (await linkedToDesign(team, target)).map((m) => m.title)
  expect(titles).toHaveLength(7)
  expect(titles).not.toContain('Not for viewers')
})
